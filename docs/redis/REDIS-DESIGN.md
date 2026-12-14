# Dhoomdhaam — Redis Design

> What Dhoomdhaam keeps in Redis, how it reaches every region, and how a seat change travels from the step that makes it to every watching screen. Redis holds seats until a fan pays and carries every seat change worldwide; the database ([DATABASE-DESIGN.md](../database/DATABASE-DESIGN.md)) decides every sale. Part of the [Dhoomdhaam architecture](../../README.md).

| | |
|---|---|
| **Status** | Draft v1.0 for discussion · 2026-12-14 |
| **Store** | Amazon ElastiCache for Redis OSS: one **Global Datastore** per cell, in cluster mode; one Redis per region for rate limits and one for Centrifugo. Locally, one Redis in Docker Compose |
| **Scope** | Holds, seat state and seat streams, GA pools, fan limits, idempotency keys, payment status and the waiting room; how they are copied across regions, expire, fail over and reach the [websocket-service](../services/websocket-service.md) |

**Contents:** [1. Principles](#1-principles) · [2. Which Redis does what](#2-which-redis-does-what) · [3. What the cell's Redis holds](#3-what-the-cells-redis-holds) · [4. Every change is one script](#4-every-change-is-one-script) · [5. From a change to every screen](#5-from-a-change-to-every-screen) · [6. Expiry and release](#6-expiry-and-release) · [7. Failures and failover](#7-failures-and-failover) · [8. Sizing](#8-sizing) · [9. Observability](#9-observability) · [10. Local development](#10-local-development)

---

## 1. Principles

1. **Redis decides holds; the database decides sales.** A hold lives only in Redis until its fan pays; every sale is a database commit. Everything in Redis except holds not yet paid for can be rebuilt from the database.
2. **Written in one region, read in every region.** Each cell's Redis follows its database: one read/write primary in the cell's active region and read-only copies in the other regions, under a second behind. No other region can grant a hold, even by mistake.
3. **Every change carries its own message.** The script that holds, sells, extends or frees a seat also appends the change to the event's seat stream, in the same indivisible step. No seat can change without its message, and screens never depend on database replication.
4. **One event, one shard.** Every key of an event carries the event's id as a hash tag, so all of an event's keys share one Redis shard and one script can change them together. Different events spread across the shards.
5. **Expiry is data, not a timer.** Every hold stores its expiry time, and every script and every read, in every region, treats a hold past its expiry as free before anything deletes it. Key time-to-live only frees memory.
6. **Every release is announced.** Redis says nothing when a key expires, so a hold's release is always written to the seat stream by a job, never left to expiry.

---

## 2. Which Redis does what

| Redis | Where | Copied to | Holds |
|---|---|---|---|
| **Cell's Redis**: one Global Datastore per cell | Primary cluster in the cell's active region | Read-only copies in the other two regions, under a second behind; inside each region, a replica of every shard in another AZ | Holds, seat state, seat streams, GA pools, fan limits, idempotency keys, payment status, waiting room |
| **Rate-limit Redis**, per region | Each region | A replica in another AZ only | Rate-limit counters for that region's traffic |
| **Centrifugo's Redis**, per region | Each region | A replica in another AZ only | Centrifugo's own state: fan-out between pods, channel history, and the stream the seat-feed relay feeds it through |

How the Redis of one cell, ap-1, reaches every region:

```mermaid
flowchart LR
  subgraph APS["ap-south-1 · active region of ap-1"]
    SV1["api-gateway, payment-service,<br/>worker-service"] -->|"hold, sell, extend, free scripts"| P[("ap-1 Redis primary<br/>read/write")]
    RL1["seat-feed relay"] -->|"reads seat streams"| P
  end
  subgraph EUC["eu-central-1 · failover region of ap-1"]
    C1[("ap-1 Redis copy<br/>read-only, promoted if ap-south-1 is lost")]
    GW1["api-gateway"] -->|"snapshots, payment status"| C1
    RL2["seat-feed relay"] -->|"reads seat streams"| C1
  end
  subgraph USE["us-east-1"]
    C2[("ap-1 Redis copy<br/>read-only")]
    GW2["api-gateway"] -->|"snapshots, payment status"| C2
    RL3["seat-feed relay"] -->|"reads seat streams"| C2
  end
  P -->|"Global Datastore, under 1 s"| C1
  P -->|"Global Datastore, under 1 s"| C2
```

- **Only the active region writes.** A service writes to a cell's Redis only while its region holds the cell's write lease. The copies are read-only, so holds are always taken in one place, whichever country the fan is in.
- **Every region uses its own cluster.** Services connect only to the cell's cluster in their own region: the primary where the cell is active, a copy everywhere else. A failover therefore changes no connection: the copy in the failover region simply starts taking writes.
- **Copies match the primary.** A Global Datastore requires the same node type and number of shards in every cluster, so the copy in the failover region can take over at full size. Copies may run fewer replicas.
- **At most two copies.** A Global Datastore copies to at most two other regions, which covers today's three. With a fourth region, each cell's Redis would be copied to its failover region and the next nearest, and the relay and api-gateway in any other region would read the nearest copy across regions.

---

## 3. What the cell's Redis holds

| Data | One per | What it holds | Lifetime |
|---|---|---|---|
| **Seat state** | Event | Every ticket that isn't free: held (with its hold and expiry), sold or blocked; the free count per tier; the event's latest sequence number | While the event is on sale |
| **Seat stream** | Event | Every change to the seat state, in order, each with its sequence number: held (with its expiry), extended, sold, freed, blocked; and notices for the fan whose hold changed | Capped to about the last 10 minutes |
| **Hold** | Hold | Its fan, tickets, the tiers' prices at Reserve, its expiry, and whether its checkout has started | Until it is sold or freed, plus a short margin |
| **Expiry index** | Event | The event's open holds, ordered by expiry time; and, for the whole cell, which events have open holds | An entry leaves when its hold is sold or freed |
| **GA pool** | Tier | The free General Admission ticket ids | While the event is on sale |
| **Fan limits** | Event and fan | The fan's active hold, and the tickets they have bought | While the event is on sale |
| **Idempotency keys** | Event | The result of each Reserve, by key | 24 hours |
| **One action at a time** | Event and fan | A short lock while a Reserve or Pay runs | Seconds |
| **Payment status** | Payment | The latest status, for the app's polling (Aurora is its fallback) | A day |
| **Waiting room** | Event | The queue and its admissions | While the on-sale lasts |

Every key carries its event's id as a hash tag, the payment status included, so a script that sells seats can update the seat state, the stream, the hold, the fan's limits and the payment status of one event in one step. A stadium's seat state is a few megabytes; the whole cell fits in a few gigabytes.

---

## 4. Every change is one script

Every change runs as one script on the cell's primary: all or nothing, with no other command in between. The shared seat module holds these scripts, so the rules for a seat exist once ([worker-service §2](../services/worker-service.md#how-the-code-is-split)).

| Script | Run by | What it does, in one step |
|---|---|---|
| **Hold** | api-gateway, at Reserve | Claims the idempotency key; checks the fan's active hold and the 8-ticket limit; holds every chosen seat that is free (or whose hold has expired), all or nothing; takes GA tickets from the pool; records the hold and adds it to the expiry index; updates the free counts; appends "held", with the expiry, to the seat stream. If any seat is taken, it changes nothing and returns the nearest free seats |
| **Start checkout** | payment-service, at Pay | Marks the hold as checking out, only while it is still valid. From then on the hold doesn't count as expired until its booking ends; the booking in the database decides |
| **Extend** | worker-service | Moves the hold's expiry 5 minutes later; appends "extended" |
| **Sell** | payment-service, once the sale has committed and reached the failover copy | Marks the seats sold for good, removes the hold and its expiry-index entry, adds the tickets to the fan's bought count, writes the payment status, appends "sold" and a notice for the fan |
| **Free** | worker-service at expiry, payment-service after the third failed payment, the audit | Removes the hold, but only if the seats still name it; returns GA tickets to their pool; updates the free counts; appends "freed" and a notice for the fan |
| **Block** | catalog-service, for an admin | Marks seats blocked or free again; appends the change |
| **Rebuild** | worker-service | Rewrites an event's seat state, pools and fan counts from the database and appends one "reset" entry with a new sequence number, so screens reload a snapshot |

**Database first, then Redis.** Sell and free run after their database commit. If the Redis step is lost (a crash right after the commit), the job that ran it is retried, and the audit compares Redis with the database every minute and repairs it through the same scripts.

---

## 5. From a change to every screen

```mermaid
flowchart LR
  S["Hold, sell, extend<br/>or free script"] -->|"same step"| ST[("Event's seat stream<br/>in the cell's Redis primary")]
  ST -->|"Global Datastore,<br/>under 1 s"| CP[("Copies of the cell's Redis<br/>in the other regions")]
  ST -->|"read every ~100 ms"| R1["seat-feed relay<br/>active region"]
  CP -->|"read every ~100 ms"| R2["seat-feed relay<br/>other regions"]
  R1 -->|"one batch per event"| C1["Centrifugo"]
  R2 -->|"one batch per event"| C2["Centrifugo"]
  C1 -->|"WebSocket"| F1["Fans near the venue"]
  C2 -->|"WebSocket"| F2["Fans on other continents"]
```

| Step | How it works |
|---|---|
| **Append** | The script that changes a seat appends the change to the event's seat stream, with the event's next sequence number |
| **Copy** | Global Datastore copies the stream, with the rest of the cell's Redis, to the other regions over the AWS backbone, typically well under a second (≈ 50–200 ms between today's regions). Nothing of ours crosses an ocean |
| **Read** | Each region's seat-feed relay reads, from its own region's cluster, the seat streams of the events watched in that region, every ~100 ms (200 ms under extreme load), starting after the last entry it saw. Copies are read-only, so it uses plain stream reads, not consumer groups (which record their position in the stream), and keeps its own position in Centrifugo's Redis, where its standby can find it |
| **Batch** | What one read returns for an event becomes one batch: the changed seats grouped by status, the free counts and the last sequence number. The relay hands it to Centrifugo, which publishes it to the event's channel and keeps it in the channel's history for reconnects. Notices go to each fan's personal channel |
| **Snapshot** | A screen that opens, or can't recover missed batches, gets the event's seat state through the api-gateway, which reads it from the cell's cluster in its own region (cached at the edge for 1 s). It then applies only batches with a higher sequence number |

| p95 | Fan near the venue | Fan on another continent |
|---|---|---|
| Script → seat stream | Same step | Same step |
| Copy to the fan's region | — (the relay reads the primary) | ≈ 50–200 ms |
| Relay read interval | Up to 100 ms (200 ms under extreme load) | Up to 100 ms (200 ms under extreme load) |
| Relay → Centrifugo → device | ≈ 20–40 ms | ≈ 20–40 ms |
| **Change to screen** | **≈ 50–150 ms** | **≈ 100–350 ms** |

The same copies serve the other local reads: a fan's payment-status polls and the event page's free counts are answered in the fan's own region, under a second behind the primary.

---

## 6. Expiry and release

- **Free at the second it expires.** A hold's expiry is stored with the hold and with each of its seats. The hold script, snapshots in every region and the counts all treat a hold past its expiry as free, and screens count down to it themselves, so a seat is back on sale everywhere at that second.
- **Nothing is announced by Redis.** Redis deletes an expired key silently, and a copy deletes it only when the primary's deletion reaches it. Expiry notifications are fire-and-forget, so a restart would lose releases; they are not used.
- **Jobs announce every release.** The hold timer (an SQS message delayed to the expiry) runs the free script within a second or two; the sweeper, every minute, runs it for every hold the expiry index shows as due. The free script appends "freed", so every region's screens turn the seat back to free, including screens whose own timer was off.
- **Once checkout starts, the database decides.** A hold marked as checking out is never freed by Redis alone: the worker-service frees, extends or keeps it according to its booking ([worker-service §3](../services/worker-service.md#3-hold-expiry-freeing-seats-that-were-not-paid)).

---

## 7. Failures and failover

| Failure | What happens | Holds not yet paid for |
|---|---|---|
| A primary node | Its replica in another AZ is promoted in seconds; Reserve for that shard's events pauses meanwhile | Those taken in its last moment may be lost; their fans pick again. The claim at Pay stops any seat being sold twice |
| A region's copy | That region's relay and api-gateway read the nearest other copy, or the primary, across regions until it is back | None lost |
| Copying between regions slows | Screens in that region update later and its snapshots are older; Reserve and Pay are unaffected | None lost |
| The cell's whole cluster in its active region | Reserve takes holds straight in the database at a lower rate while the cluster is replaced and rebuilt from the database | Lost; their fans pick again |
| The cell's active region | In the cell-failover runbook, the copy in the failover region is promoted to primary (usually under a minute; ElastiCache never fails over across regions by itself), and the other copy follows it. Before the cell reopens, the worker-service checks the promoted Redis against the promoted database: every booking and sold seat is corrected from the database | Kept, except those taken in the last second before the loss |
| Moving back | A planned switch of the Global Datastore back to the home region, at the same time as the database's switchover | All kept |

---

## 8. Sizing

- **Per cell:** cluster mode with 2 shards to start, each a primary and a replica in another AZ, on memory-optimized nodes; the copy in each other region is the same size. Shards are added as the cell grows.
- **Per event:** one event's keys live on one shard. A shard runs far more hold scripts per second than the waiting room admits for one event, and different events spread across shards.
- **Per region:** the rate-limit Redis and Centrifugo's Redis are each one primary with a replica in another AZ.
- **Cost:** in [COST.md](../cost/COST.md), on the ElastiCache line.

---

## 9. Observability

- Copy lag per cell and region, alarmed above one second.
- Script latency and errors per script; holds per second, lost races, holds that reach Pay.
- Seat-stream length and the relay's lag per region, from append to batch.
- Time from a hold's expiry to its "freed"; holds freed by the timer versus the sweeper.
- Memory, CPU and commands per shard, to spot a hot event.
- Differences the audit found and repaired.

---

## 10. Local development

Docker Compose runs one Redis that plays every role: each cell's Redis and its copies, the rate limits and Centrifugo's Redis. The same scripts run against it, and Centrifugo reads its stream through the same consumer as in production.
