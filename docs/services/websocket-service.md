# websocket-service

> Pushes every hold, sale and release to the fans watching an event, on every continent, typically within 100–350 ms, and tells each fan about their own hold. Built on **[Centrifugo](https://centrifugal.dev)**, an open-source real-time messaging server, with a small **seat-feed relay** that feeds it from the seat streams in its own region's copy of each cell's Redis. Public through AWS Global Accelerator, and changes no data. Part of the [Dhoomdhaam architecture](../../README.md).

| | |
|---|---|
| **Runs as** | Per region: a Centrifugo v6 cluster (open source, Apache 2.0) of ≥ 3 pods over 3 AZs on Amazon EKS behind a Network Load Balancer, with its own Redis (ElastiCache, multi-AZ) for fan-out between pods, channel history and the relay's positions; and the seat-feed relay (Node.js), one active replica with a standby |
| **Public through** | AWS Global Accelerator, which connects each device to its nearest healthy region |
| **Talks to** | Each cell's Redis in its own region, the primary where the cell is active and the read-only copy elsewhere (the relay, as a read-only user that can read only seat streams); the region's Centrifugo Redis; browsers |
| **Fed by** | The events' seat streams ([Redis design](../redis/REDIS-DESIGN.md)): "held" from the [api-gateway](api-gateway.md)'s hold script, the moment a hold is taken; "sold", and "freed" after a third failed payment, from [payment-service](payment-service.md); "freed" at hold expiry and "extended" while a payment is processing from the [worker-service](worker-service.md) |
| **Why Centrifugo** | [AWS API Gateway WebSockets vs Centrifugo](aws-api-websocket-vs-centrifugo.md) |

---

## 1. How it works

```mermaid
flowchart LR
  GW["api-gateway<br/>hold script"] -->|"same step"| ST[("Event's seat stream<br/>in the cell's Redis primary")]
  PAY["payment-service<br/>sell and free scripts"] -->|"same step"| ST
  WK["worker-service<br/>extend and free scripts"] -->|"same step"| ST
  ST -->|"Global Datastore<br/>under 1 s"| CP[("Copies of the cell's Redis<br/>in the other regions")]
  ST -->|"read every ~100 ms"| RL1["seat-feed relay<br/>active region"]
  CP -->|"read every ~100 ms"| RL2["seat-feed relay<br/>other regions"]
  RL1 -->|"Redis Stream, one batch per event"| C1["Centrifugo cluster<br/>+ its Redis: history, relay positions"]
  RL2 -->|"Redis Stream, one batch per event"| C2["Centrifugo cluster<br/>+ its Redis: history, relay positions"]
  C1 -->|"WebSocket"| F1["Fans near<br/>the venue"]
  C2 -->|"WebSocket"| F2["Fans on<br/>other continents"]
```

| Step | How it works |
|---|---|
| **Appending** | The script that holds, sells, extends or frees a seat (run by the api-gateway, payment-service or worker-service) takes the event's next **sequence number** and appends the change to the event's **seat stream** in the cell's Redis, in the same indivisible step that changes the seat. No seat can change without its message. Changes come from the app, never from database replication, so a hold reaches screens long before any read database could show it. Publishers know nothing about Centrifugo |
| **Copying** | Each cell's Redis is an ElastiCache Global Datastore: Global Datastore copies it, seat streams included, from the primary in the cell's active region to the other regions over the AWS backbone, typically in ≈ 50–200 ms. A change crosses the ocean once per region, inside AWS, not once per fan. Centrifugo has no cross-region federation, so these copies, read by each region's relay, are what make each regional cluster complete |
| **Reading** | The seat-feed relay in each region reads, from its own region's cluster of every cell, the seat streams of the events watched in that region (from Centrifugo's list of active channels), every ~100 ms, stretched to about 200 ms under extreme load (when a hot event's change rate passes a threshold). It starts after the last entry it saw. Copies are read-only, so it uses plain stream reads, not consumer groups (which record their position in the stream itself), and saves its position per event in Centrifugo's Redis, where its standby finds it |
| **Batching** | What one read returns for an event becomes one compact batch that groups the changed seats by new status (held with expiry, sold, freed) with the free count per tier and the last sequence number. The relay adds it, as a publish command, to its own region's **Centrifugo Redis Stream**; Centrifugo's Redis Stream consumer reads the stream and publishes each batch into the event's channel. Every command carries an idempotency key made from the event and the batch's last sequence number, so an entry processed twice is never delivered twice. Centrifugo pods take entries in parallel, so batches can arrive out of order: screens apply a seat change only if its sequence number is newer than the one they hold |
| **Personal notices** | Notices in the seat stream for the fan whose hold changed (extended, expired, sold) go to that fan's personal channel, in every region, so they reach the fan wherever their device is connected |
| **Fan-out** | Centrifugo stores the batch in the event's channel history and sends it, through its Redis, to every pod with fans watching that event, which write it to each socket |
| **Connecting** | The app opens one connection with Centrifugo's JavaScript SDK while an event page is open: WebSocket, with HTTP-streaming or SSE as fallbacks, through Global Accelerator to the nearest healthy region. It carries a short-lived connection token from the api-gateway, which the SDK renews before it expires. Fans still in the waiting room are not subscribed to seat updates |
| **Recovering** | Each event channel keeps about a minute of history. A device that reconnects to the same region sends its last position and gets every batch it missed, in order. If that isn't possible (a different region, or history expired), Centrifugo says so, and the app loads a snapshot from the api-gateway, then applies only batches with a higher sequence number |
| **Healing** | No change depends on a message that could be lost: the message is appended in the same step as the change, and each seat stream keeps about the last 10 minutes, so a relay that restarts, or a copy that falls behind, resumes from its saved position. A relay whose position has already been trimmed from the stream publishes a reset, and screens load a snapshot. A Redis step lost after a database commit is retried by its job and repaired by the worker-service's audit within a minute |
| **Slow devices** | Centrifugo disconnects a device whose send queue overflows; it recovers on reconnect |
| **Reconnects** | The SDK reconnects with backoff and random jitter, so a failed pod or region doesn't trigger a reconnect storm |

## 2. What it carries

Changed seats only, never the whole seat plan on every change: a stadium-sized plan sent to 50,000 screens several times a second would be gigabytes per second, while a change is a few bytes per seat.

| Channel | Who can subscribe | Carries | When |
|---|---|---|---|
| **Event seats**, one per event | Any connected fan (public data, no subscription token) | Changed seats grouped by new status (held with its expiry time, sold or free), the new free count per tier, and the sequence number | Batched per event about every 100 ms, 200 ms under extreme load |
| **Personal**, one per fan | Only that fan (a user-limited channel) | Their own hold: extended, expired, sold | When it happens |

The **snapshot** (every held and sold seat in compact form, a few KB even for a stadium, with the free count per tier and the current sequence number) is a public query to the api-gateway, answered from the event's seat state in its own region's copy of the cell's Redis (the primary where the cell is active) and cached at the edge for one second. A fan's own hold also comes back in the Reserve response, and their payment result from polling the api-gateway.

## 3. From change to screen (p95)

| Step | Fan near the venue (the cell's active region) | Fan on another continent |
|---|---|---|
| Script → seat stream | ≈ 2 ms, same step as the change | ≈ 2 ms, same step as the change |
| Copy to the fan's region | none: the relay reads the primary | ≈ 50–200 ms (Global Datastore) |
| Relay read interval and batching | up to 100 ms (200 ms under extreme load) | up to 100 ms (200 ms under extreme load) |
| Relay → Centrifugo → device | ≈ 20–40 ms | ≈ 20–40 ms |
| **Total** | **≈ 50–150 ms** | **≈ 100–350 ms** |

## 4. When something fails

| Failure | What happens | Fan impact |
|---|---|---|
| A Centrifugo pod | Its devices reconnect to other pods with jitter and recover missed batches from the channel history | Updates pause for a second or two |
| The region's Centrifugo Redis fails over | Pods reconnect to the new primary. If history was lost, devices are told recovery failed and load a snapshot; if the relay's positions were lost, it publishes a reset for each event and starts from the newest entries | Updates pause for a few seconds |
| The active relay | The standby takes over within seconds from the saved positions, so no change is skipped | Updates pause for a few seconds |
| A relay falls behind the stream's cap | Its position has been trimmed: it publishes a reset for that event, screens load a snapshot, and it starts from the newest entry | One snapshot reload |
| The region's copy of a cell's Redis is unavailable | The relay reads the nearest other copy, or the primary, across regions until it is back | Updates on that continent slightly slower |
| Copying between regions slows | Screens in that region update later; Reserve and Pay are unaffected. Copy lag is alarmed above one second | Updates on that continent later |
| The cell moves to its failover region | The copy there is promoted to primary with its seat streams; every relay keeps reading the same cluster in its own region, so no connection changes | Updates for that cell's events pause briefly |
| The service in one region | Global Accelerator sends its fans to the next-nearest region; their devices load a snapshot there | Updates slightly slower |
| The service in every region | The app polls availability through the api-gateway | Counts a few seconds stale; booking unaffected |

## 5. Security

- Connection tokens are short-lived, signed by the api-gateway, and checked by Centrifugo with the api-gateway's published public keys; no database call.
- Clients can only subscribe: publishing, presence and history calls from clients are disabled. Personal channels are open only to their own fan.
- Only the relay can add to the region's Centrifugo stream (its own Redis user). Centrifugo's server API stays on the private network behind an API key.
- Channels carry only public seat status and a fan's own hold, never other personal data.
- The relay reads each cell's Redis in its own region only, as a read-only user that can read only seat streams; Global Datastore does the copying between regions over the AWS backbone. Every Redis connection uses AUTH and TLS.
- The service changes no booking data: every hold still goes through the api-gateway and the cell's Redis primary, and every sale through payment-service and the database.

## 6. Scaling and capacity

- About 50,000 connections at peak, spread over every region; Centrifugo pods scale on open connections, from Centrifugo's own metrics.
- Each region keeps room for a neighbor region's fans, in case that region fails.
- Centrifugo's Redis is one primary with a replica per region. Open-source Centrifugo doesn't support sharded pub/sub on Redis Cluster, and one Redis primary carries the batched load with room to spare.
- Each relay reads every watched event's seat stream in one pass per Redis shard, handles a few thousand changes a second at the peak of a flash on-sale, and publishes about 10 batches a second per hot event, or 5 under extreme load.
- Capacity is raised before every scheduled on-sale, in the regions its fans come from.

## 7. Open source and PRO

Everything above uses open-source Centrifugo. Centrifugo PRO (a commercial license) adds features to consider later:

| PRO feature | When it would help |
|---|---|
| Sharded pub/sub on Redis Cluster | If one Redis primary per region is no longer enough |
| Push notifications | To send hold and ticket notices to closed apps without a separate push service |
| Per-operation rate limits, analytics and tracing | Finer abuse control and observability |

## 8. Alternatives considered

| Option | In Dhoomdhaam |
|---|---|
| **AWS API Gateway WebSockets** | **Not used** for on-sales: per-message billing, no broadcast (one call per connection) and handshake limits. See [AWS API Gateway WebSockets vs Centrifugo](aws-api-websocket-vs-centrifugo.md) |
| **A custom Go WebSocket server** | **Not used:** reconnect recovery, client SDKs, transport fallbacks, token renewal and metrics would all be ours to build and maintain |
| **AWS AppSync Events** | **Not used:** managed and regional, with less control over batching, recovery and snapshots |
| **Kafka, Kinesis, SNS + SQS or EventBridge between regions** | **Not used:** slower across regions than the cells' Redis copies, which Global Datastore already keeps for holds, or built for integration rather than sub-second broadcasts |
| **Pub/sub on each cell's Redis, subscribed to across regions** | **Not used:** a message published while a subscription is down is lost, and each region would hold a connection to every other region. A seat stream copied by Global Datastore is resumed from a saved position and needs no cross-region connection |
| **Redis expiry notifications** | **Not used:** they are fire-and-forget and raised only where the key is deleted, so a restart loses releases. Jobs announce every release ([Redis design §6](../redis/REDIS-DESIGN.md#6-expiry-and-release)) |
| **Centrifugo reading the seat streams itself** | **Not used:** its stream consumer reads with consumer groups, which a read-only copy refuses, and it expects publish commands, not seat changes; the relay also batches |
| **NATS as Centrifugo's broker** | **Not used:** no channel history, so no recovery on reconnect |

## 9. Observability

- Centrifugo's Prometheus metrics: connections and subscriptions per pod, messages sent, dropped slow devices, API calls.
- Change-to-screen latency on each continent, measured from the change time carried in each batch.
- Copy lag of each cell's Redis in each region, and the relay's lag from append to batch.
- Recoveries that succeeded versus snapshots loaded; resets published.
- Standby takeovers; Centrifugo stream backlog and consumer errors.
