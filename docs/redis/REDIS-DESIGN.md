# Dhoomdhaam — Redis Design

> What Dhoomdhaam keeps in Redis, how it reaches every region, and how a seat change travels from the step that makes it to every watching screen. Redis holds seats until a fan pays and carries every seat change worldwide; the database ([DATABASE-DESIGN.md](../database/DATABASE-DESIGN.md)) decides every sale. Part of the [Dhoomdhaam architecture](../../README.md).

| | |
|---|---|
| **Status** | Draft v1.1 for discussion · 2026-12-15, for architecture blueprint v1.6 |
| **Store** | Amazon ElastiCache for Redis OSS: per cell, one **2-region Global Datastore** in cluster mode (primary in the cell's active region, one read-only copy in its failover region); per region, a **seat-cache Redis** fed from Amazon MSK, a rate-limit Redis and a Centrifugo Redis. Locally, one Redis in Docker Compose |
| **Scope** | Holds, seat state and seat streams, GA pools, fan limits, idempotency keys, payment status and the waiting room; how they fail over, expire, reach every region through Amazon MSK and reach the [websocket-service](../services/websocket-service.md) |

**Contents:** [1. Principles](#1-principles) · [2. Which Redis does what](#2-which-redis-does-what) · [3. What each Redis holds](#3-what-each-redis-holds) · [4. Every change is one script](#4-every-change-is-one-script) · [5. From a change to every screen](#5-from-a-change-to-every-screen) · [6. Expiry and release](#6-expiry-and-release) · [7. Failures and failover](#7-failures-and-failover) · [8. Sizing](#8-sizing) · [9. Observability](#9-observability) · [10. Local development](#10-local-development)

---

## 1. Principles

1. **Redis decides holds; the database decides sales.** A hold lives only in Redis until its fan pays; every sale is a database commit. Everything in Redis except holds not yet paid for can be rebuilt from the database.
2. **Written in one region, copied to one.** Each cell's Redis follows its database: one read/write primary in the cell's active region and one read-only copy in its failover region, under a second behind, kept only so the failover region can take over with the holds. No other region can grant a hold, even by mistake.
3. **Every change carries its own message.** The script that holds, sells, extends or frees a seat also appends the change to the event's seat stream, in the same indivisible step. No seat can change without its message, and screens never depend on database replication.
4. **One event, one shard.** Every key of an event carries the event's id as a hash tag (`{event_id}`), so all of an event's keys share one Redis shard and one script can change them together. Different events spread across the shards.
5. **Expiry is data, not a timer.** Every hold stores its expiry time, and every script and every read treats a hold past its expiry as free before anything deletes it. Key time-to-live only frees memory.
6. **Every release is announced.** Redis says nothing when a key expires, so a hold's release is always written to the seat stream by a job, never left to expiry.
7. **Other regions read a cache, never the cell's Redis.** Seat changes and payment status reach every region through Amazon MSK into that region's seat-cache Redis, which serves snapshots, counts, status polls and Centrifugo. The cache is for display only: it can lag, but it never decides a hold.

---

## 2. Which Redis does what

| Redis | Where | Copied to | Holds |
|---|---|---|---|
| **Cell's Redis**: one 2-region Global Datastore per cell | Primary cluster in the cell's active region | A read-only copy in the cell's failover region only, under a second behind; inside each region, a replica of every shard in another AZ | Holds, seat state, seat streams, GA pools, fan limits, idempotency keys, one-action locks, payment status, waiting room |
| **Seat-cache Redis**, per region | Each region | A replica in another AZ only; filled from Amazon MSK | The seat state of every event of every cell, and the latest status of every payment, for local reads |
| **Rate-limit Redis**, per region | Each region | A replica in another AZ only | Rate-limit counters for that region's traffic |
| **Centrifugo's Redis**, per region | Each region | A replica in another AZ only | Centrifugo's own state: fan-out between pods, channel history, and the stream the seat-feed consumer feeds it through |

How the Redis of one cell, `ap`, reaches every region:

```mermaid
flowchart LR
  subgraph APS["ap-south-1 · active region of cell ap"]
    SV1["api-gateway, payment-service,<br/>worker-service"] -->|"hold, sell, extend, free scripts"| P[("Cell ap Redis primary<br/>read/write")]
    RL["seat-stream relay"] -->|"reads seat streams"| P
    SC1[("Seat-cache Redis")]
  end
  subgraph EUC["eu-central-1 · failover region of cell ap"]
    C1[("Cell ap Redis copy<br/>read-only, no app reads;<br/>promoted if ap-south-1 is lost")]
    SC2[("Seat-cache Redis")]
  end
  subgraph USE["us-east-1"]
    SC3[("Seat-cache Redis")]
  end
  P -->|"Global Datastore, under 1 s"| C1
  RL -->|"seat changes, payment status"| MSK(["Amazon MSK<br/>MirrorMaker 2 across regions"])
  MSK -->|"seat-feed consumer"| SC1 & SC2 & SC3
```

- **Only the active region writes.** A service writes to a cell's Redis only while its region holds the cell's write lease. The copy is read-only, so holds are always taken in one place, whichever country the fan is in.
- **One copy, for failover only.** The Global Datastore copy serves no application reads. A Global Datastore requires the same node type and number of shards in every cluster, so the copy can take over at full size; it may run fewer replicas.
- **Every region reads its own seat cache.** The api-gateway's snapshots, counts and payment-status polls, and Centrifugo's live updates, are served from the seat-cache Redis in the fan's own region. Because the fan-out runs through MSK, not Global Datastore, it is not bound by Global Datastore's limit of two secondary regions: a fourth region needs only its own MSK cluster, consumer and seat cache.
- **A failover changes no read path.** The seat caches keep consuming the same MSK topics; only the cell's relay restarts, in the failover region, against the promoted copy.

---

## 3. What each Redis holds

**The cell's Redis:**

| Data | One per | What it holds | Lifetime |
|---|---|---|---|
| **Seat state** | Event | Every ticket that isn't free: held (with its hold and expiry), sold or blocked; the free count per tier; the event's latest sequence number | While the event is on sale |
| **Seat stream** | Event | Every change to the seat state, in order, each with its sequence number: held (with its expiry), extended, sold, freed, blocked; payment status changes; and notices for the fan whose hold changed | Capped to about the last 10 minutes |
| **Hold** | Hold | Its fan, tickets, the tiers' prices at Reserve, its expiry, and whether its checkout has started | Until it is sold or freed, plus a short margin |
| **Expiry index** | Event | The event's open holds, ordered by expiry time; and, for the whole cell, which events have open holds | An entry leaves when its hold is sold or freed |
| **GA pool** | Tier | The free General Admission ticket ids | While the event is on sale |
| **Fan limits** | Event and fan | The fan's active hold, and the tickets they have bought | While the event is on sale |
| **Idempotency keys** | Event | The result of each Reserve, by key | 24 hours |
| **One action at a time** | Event and fan | A short lock while a Reserve or Pay runs | Seconds |
| **Payment status** | Payment | The latest status, written by payment-service and relayed to every seat cache (Aurora is its fallback) | A day |
| **Waiting room** | Event | The queue and its admissions | While the on-sale lasts |
| **Relay position** | Event | The last seat-stream entry the relay published to MSK | While the event is on sale |

Every key carries its event's id as a hash tag, the payment status included, so a script that sells seats can update the seat state, the stream, the hold, the fan's limits and the payment status of one event in one step. A stadium's seat state is a few megabytes; the whole cell fits in a few gigabytes.

**The seat-cache Redis** holds, for every event of every cell, the seat state rebuilt from the relayed changes (held seats with their expiry, sold and blocked seats, the free count per tier and the last sequence number), and each payment's latest status for a day. It is written only by the seat-feed consumer, applies a change only if its sequence number is newer than the one it holds, and can be rebuilt at any time by replaying the topics (kept 7 days in MSK).

---

## 4. Every change is one script

Every change runs as one script on the cell's primary: all or nothing, with no other command in between. The shared seat module holds these scripts, so the rules for a seat exist once ([worker-service §2](../services/worker-service.md#how-the-code-is-split)).

| Script | Run by | What it does, in one step |
|---|---|---|
| **Hold** | api-gateway, at Reserve | Claims the idempotency key; checks the fan's active hold and the 8-ticket limit; holds every chosen seat that is free (or whose hold has expired), all or nothing; takes GA tickets from the pool; records the hold and adds it to the expiry index; updates the free counts; appends "held", with the expiry, to the seat stream. If any seat is taken, it changes nothing; the api-gateway then reports which seats another fan holds, so the fan can continue without them |
| **Start checkout** | payment-service, at Pay | Marks the hold as checking out, only while it is still valid. From then on the hold doesn't count as expired until its booking ends; the booking in the database decides |
| **Payment status** | payment-service | Writes the payment's latest status and appends it to the seat stream, so it reaches every region's seat cache |
| **Extend** | worker-service | Moves the hold's expiry 5 minutes later; appends "extended" |
| **Sell** | payment-service, once the sale has committed and the 100 ms LSN poller has seen it reach the failover copy | Marks the seats sold for good, removes the hold and its expiry-index entry, adds the tickets to the fan's bought count, writes the payment status, appends "sold" and a notice for the fan |
| **Free** | worker-service at expiry, payment-service after the third failed payment, the audit | Removes the hold, but only if the seats still name it; returns GA tickets to their pool; updates the free counts; appends "freed" and a notice for the fan |
| **Block** | api-gateway, for an admin | Marks seats blocked or free again; appends the change |
| **Rebuild** | worker-service | Rewrites an event's seat state, pools and fan counts from the database and appends one "reset" entry with a new sequence number, so screens reload a snapshot |

**Database first, then Redis.** Sell and free run after their database commit. If the Redis step is lost (a crash right after the commit), the job that ran it is retried, and the audit compares Redis with the database every minute and repairs it through the same scripts.

---

## 5. From a change to every screen

```mermaid
flowchart LR
  S["Hold, sell, extend<br/>or free script"] -->|"same step"| ST[("Event's seat stream<br/>in the cell's Redis primary")]
  ST -->|"read every ~100 ms"| RL["seat-stream relay<br/>cell's active region"]
  RL -->|"one batch per event"| MSK(["Amazon MSK<br/>MirrorMaker 2 to every region"])
  MSK --> CN["seat-feed consumer<br/>in each region"]
  CN -->|"apply if newer"| SC[("Seat-cache Redis")]
  CN -->|"publish"| C["Centrifugo"]
  C -->|"WebSocket"| F["Fans in that region"]
```

| Step | How it works |
|---|---|
| **Append** | The script that changes a seat appends the change to the event's seat stream, with the event's next sequence number |
| **Relay** | One seat-stream relay per cell, in its active region, reads the seat streams of the cell's events on sale every ~100 ms (200 ms under extreme load), starting after the last entry it published. What one read returns for an event becomes one batch: the changed seats grouped by status, the free counts, the last sequence number, and any payment status changes and fan notices. It publishes the batch to the cell's seat-change topic in MSK, keyed by event so an event's batches stay in order, then saves its position in the cell's Redis |
| **Copy** | MirrorMaker 2 copies the topic to the MSK cluster in every other region over the AWS backbone, typically ≈ 50–200 ms between today's regions. A change crosses the ocean once per region, not once per fan |
| **Consume** | In each region, the [websocket-service](../services/websocket-service.md)'s seat-feed consumer reads every cell's topic, applies each batch to the region's seat-cache Redis, and hands it to Centrifugo, which publishes it to the event's channel and keeps it in the channel's history for reconnects. Notices and payment status go to each fan's personal channel |
| **Snapshot** | A screen that opens, or can't recover missed batches, gets the event's seat state through the api-gateway, which reads it from its own region's seat-cache Redis (cached at the edge for 1 s). It then applies only batches with a higher sequence number |

| p95 | Fan near the venue | Fan on another continent |
|---|---|---|
| Script → seat stream | Same step | Same step |
| Relay read interval | Up to 100 ms (200 ms under extreme load) | Up to 100 ms (200 ms under extreme load) |
| Relay → MSK → consumer | ≈ 10–20 ms | ≈ 60–220 ms (MirrorMaker 2) |
| Consumer → Centrifugo → device | ≈ 20–40 ms | ≈ 20–40 ms |
| **Change to screen** | **≈ 50–150 ms** | **≈ 100–350 ms** |

The same path serves the other local reads: a fan's payment-status polls and the event page's free counts are answered from the seat cache in the fan's own region, under a second behind the primary.

---

## 6. Expiry and release

- **Free at the second it expires.** A hold's expiry is stored with the hold and with each of its seats. The hold script, the snapshots and the counts all treat a hold past its expiry as free, and screens count down to it themselves, so a seat is back on sale everywhere at that second.
- **Nothing is announced by Redis.** Redis deletes an expired key silently. Expiry notifications are fire-and-forget, so a restart would lose releases; they are not used.
- **Jobs announce every release.** The hold timer (an SQS message delayed to the expiry, and a new 5-minute timer after each extension) runs the free script within a second or two; the sweeper, every minute, runs it for every hold the expiry index shows as due. The free script appends "freed", so every region's screens turn the seat back to free, including screens whose own timer was off.
- **Once checkout starts, the database decides.** A hold marked as checking out is never freed by Redis alone: the worker-service frees, extends or keeps it according to its booking ([worker-service §3](../services/worker-service.md#3-hold-expiry-freeing-seats-that-were-not-paid)).

---

## 7. Failures and failover

| Failure | What happens | Holds not yet paid for |
|---|---|---|
| A primary node | Its replica in another AZ is promoted in seconds; Reserve for that shard's events pauses meanwhile | Those taken in its last moment may be lost; their fans pick again. The claim at Pay stops any seat being sold twice |
| The failover region's copy | Nothing reads it, so fans see no change; the cell runs without a warm Redis copy until it is back, and is alarmed | None lost |
| A region's seat-cache Redis | That region's api-gateway and Centrifugo read the nearest healthy region's seat cache; the consumer rebuilds it by replaying the topics from MSK | None lost |
| MSK or MirrorMaker 2 slows | Screens and snapshots in the affected regions update later; Reserve and Pay are unaffected, and nothing is lost: the relay keeps its position and MSK keeps 7 days | None lost |
| The cell's whole cluster in its active region | Reserve takes holds straight in the database, with concurrency caps, while the cluster is replaced and rebuilt from the database | Lost; their fans pick again |
| The cell's active region | The automated regional failover (~6 min) promotes the copy in the failover region to primary; ElastiCache never fails over across regions by itself. The relay starts there from its saved position, which came over with the copy. Before the cell reopens, the worker-service checks the promoted Redis against the promoted database: every booking and sold seat is corrected from the database | Kept, except those taken in the last second before the loss |
| Moving back | A planned switch of the Global Datastore back to the home region, at the same time as the database's switchover | All kept |

---

## 8. Sizing

- **Per cell:** cluster mode with 2 shards to start, each a primary and a replica in another AZ, on memory-optimized nodes; the copy in the failover region is the same size. Shards are added as the cell grows.
- **Per event:** one event's keys live on one shard. A shard runs far more hold scripts per second than the waiting room admits for one event, and different events spread across shards.
- **Per region:** the seat-cache Redis holds every event's seat state and a day of payment statuses (a few gigabytes), as a primary with a replica in another AZ, with shards added for read load; the rate-limit Redis and Centrifugo's Redis are each one primary with a replica in another AZ.
- **Cost:** in [COST.md](../cost/COST.md), on the ElastiCache line.

---

## 9. Observability

- Copy lag of each cell's Redis to its failover region, alarmed above one second.
- Script latency and errors per script; holds per second, lost races, holds that reach Pay.
- Seat-stream length; the relay's lag from append to MSK; MirrorMaker 2 and consumer lag per region, from append to seat cache.
- Time from a hold's expiry to its "freed"; holds freed by the timer versus the sweeper.
- Memory, CPU and commands per shard, to spot a hot event.
- Differences the audit found and repaired.

---

## 10. Local development

Docker Compose runs one Redis that plays every role: each cell's Redis and its failover copy, the seat cache, the rate limits, the hold timers' queue and Centrifugo's Redis. There is no MSK locally: seat changes are published straight to Centrifugo's Redis Stream, which Centrifugo reads through the same consumer as in production.
