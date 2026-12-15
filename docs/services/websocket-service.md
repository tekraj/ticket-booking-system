# websocket-service

> Pushes every hold, sale and release to the fans watching an event, on every continent, typically within 100–350 ms, and tells each fan about their own hold and payment. Built on **[Centrifugo](https://centrifugal.dev)**, an open-source real-time messaging server, with two small Node.js parts: a **seat-stream relay** per cell that carries the seat streams of the cell's Redis into **Amazon MSK**, and a **seat-feed consumer** per region that applies them to the region's seat-cache Redis and feeds Centrifugo. Public through AWS Global Accelerator, and changes no booking data. Part of the [Dhoomdhaam architecture](../../README.md).

| | |
|---|---|
| **Runs as** | Per region, on Amazon EKS: a Centrifugo v6 cluster (open source, Apache 2.0) of ≥ 3 pods over 3 AZs behind a Network Load Balancer, with its own Redis (ElastiCache, multi-AZ) for fan-out between pods and channel history; and the seat-feed consumer (Node.js), a Kafka consumer group of ≥ 2 pods. Per cell, in its active region: the seat-stream relay (Node.js), one active replica with a standby |
| **Public through** | AWS Global Accelerator, which connects each device to its nearest healthy region |
| **Talks to** | The primary of each cell's Redis (the relay, as a user that can read only seat streams and write only its own positions); the region's Amazon MSK cluster; the region's seat-cache Redis and Centrifugo Redis (the consumer); browsers |
| **Fed by** | The events' seat streams ([Redis design](../redis/REDIS-DESIGN.md)): "held" from the [api-gateway](api-gateway.md)'s hold script, the moment a hold is taken; "sold", payment status, and "freed" after a third failed payment, from [payment-service](payment-service.md); "freed" at hold expiry and "extended" while a payment is processing from the [worker-service](worker-service.md) |
| **Why Centrifugo** | [AWS API Gateway WebSockets vs Centrifugo](aws-api-websocket-vs-centrifugo.md) |

---

## 1. How it works

```mermaid
flowchart LR
  GW["api-gateway<br/>hold script"] -->|"same step"| ST[("Event's seat stream<br/>in the cell's Redis primary")]
  PAY["payment-service<br/>sell, status and free scripts"] -->|"same step"| ST
  WK["worker-service<br/>extend and free scripts"] -->|"same step"| ST
  ST -->|"read every ~100 ms"| RL["seat-stream relay<br/>cell's active region"]
  RL -->|"one batch per event"| MSK(["Amazon MSK<br/>MirrorMaker 2 to every region"])
  MSK --> CN1["seat-feed consumer<br/>region near the venue"]
  MSK --> CN2["seat-feed consumer<br/>other regions"]
  CN1 --> SC1[("Seat-cache Redis")]
  CN2 --> SC2[("Seat-cache Redis")]
  CN1 -->|"Redis Stream"| C1["Centrifugo cluster<br/>+ its Redis: history"]
  CN2 -->|"Redis Stream"| C2["Centrifugo cluster<br/>+ its Redis: history"]
  C1 -->|"WebSocket"| F1["Fans near<br/>the venue"]
  C2 -->|"WebSocket"| F2["Fans on<br/>other continents"]
```

| Step | How it works |
|---|---|
| **Appending** | The script that holds, sells, extends or frees a seat (run by the api-gateway, payment-service or worker-service) takes the event's next **sequence number** and appends the change to the event's **seat stream** in the cell's Redis, in the same indivisible step that changes the seat. No seat can change without its message. Changes come from the app, never from database replication, so a hold reaches screens long before any read database could show it. Publishers know nothing about MSK or Centrifugo |
| **Relaying** | Each cell's seat-stream relay, in the cell's active region, reads the seat streams of the cell's events on sale from the primary every ~100 ms, stretched to about 200 ms under extreme load (when a hot event's change rate passes a threshold), starting after the last entry it published. What one read returns for an event becomes one compact **batch** that groups the changed seats by new status (held with expiry, sold, freed) with the free count per tier, the last sequence number, and any payment status changes and fan notices. The relay publishes it to the cell's seat-change topic in MSK, keyed by event so an event's batches stay in order, and saves its position per event in the cell's Redis, where its standby finds it |
| **Copying** | MirrorMaker 2 copies each cell's topic to the MSK cluster in every other region over the AWS backbone, typically in ≈ 50–200 ms. A change crosses the ocean once per region, inside AWS, not once per fan. Centrifugo has no cross-region federation, so these copies are what make each regional cluster complete; adding a region needs no change to any cell |
| **Consuming** | In each region, the seat-feed consumer reads every cell's topic and, for each batch, applies it to the region's **seat-cache Redis** (only if its sequence number is newer than the one stored) and adds it, as a publish command, to its region's **Centrifugo Redis Stream**; Centrifugo's Redis Stream consumer reads the stream and publishes each batch into the event's channel. Every command carries an idempotency key made from the event and the batch's last sequence number, so a batch delivered twice is never published twice. Centrifugo pods take entries in parallel, so batches can arrive out of order: screens apply a seat change only if its sequence number is newer than the one they hold |
| **Personal notices** | Notices for the fan whose hold or payment changed (extended, expired, sold, payment failed) go to that fan's personal channel, in every region, so they reach the fan wherever their device is connected |
| **Fan-out** | Centrifugo stores the batch in the event's channel history and sends it, through its Redis, to every pod with fans watching that event, which write it to each socket |
| **Connecting** | The app opens one connection with Centrifugo's JavaScript SDK while an event page is open: WebSocket, with HTTP-streaming or SSE as fallbacks, through Global Accelerator to the nearest healthy region. It carries a short-lived connection token from the api-gateway, which the SDK renews before it expires. Fans still in the waiting room are not subscribed to seat updates |
| **Recovering** | Each event channel keeps about a minute of history. A device that reconnects to the same region sends its last position and gets every batch it missed, in order. If that isn't possible (a different region, or history expired), Centrifugo says so, and the app loads a snapshot from the api-gateway, then applies only batches with a higher sequence number |
| **Healing** | No change depends on a message that could be lost: the message is appended in the same step as the change, each seat stream keeps about the last 10 minutes, and MSK keeps every topic for 7 days. A relay that restarts resumes from its saved position; a consumer resumes from its committed offsets; a seat cache can be rebuilt by replaying the topics. A relay whose position has already been trimmed from the stream publishes a reset, and screens load a snapshot. A Redis step lost after a database commit is retried by its job and repaired by the worker-service's audit within a minute |
| **Slow devices** | Centrifugo disconnects a device whose send queue overflows; it recovers on reconnect |
| **Reconnects** | The SDK reconnects with backoff and random jitter, so a failed pod or region doesn't trigger a reconnect storm |

## 2. What it carries

Changed seats only, never the whole seat plan on every change: a stadium-sized plan sent to 50,000 screens several times a second would be gigabytes per second, while a change is a few bytes per seat.

| Channel | Who can subscribe | Carries | When |
|---|---|---|---|
| **Event seats**, one per event | Any connected fan (public data, no subscription token) | Changed seats grouped by new status (held with its expiry time, sold or free), the new free count per tier, and the sequence number | Batched per event about every 100 ms, 200 ms under extreme load |
| **Personal**, one per fan | Only that fan (a user-limited channel) | Their own hold and payment: extended, expired, sold, payment status | When it happens |

The **snapshot** (every held and sold seat in compact form, a few KB even for a stadium, with the free count per tier and the current sequence number) is a public query to the api-gateway, answered from its own region's seat-cache Redis and cached at the edge for one second. A fan's own hold also comes back in the Reserve response, and their payment result from polling the api-gateway.

## 3. From change to screen (p95)

| Step | Fan near the venue (the cell's active region) | Fan on another continent |
|---|---|---|
| Script → seat stream | ≈ 2 ms, same step as the change | ≈ 2 ms, same step as the change |
| Relay read interval and batching | up to 100 ms (200 ms under extreme load) | up to 100 ms (200 ms under extreme load) |
| Relay → MSK → consumer | ≈ 10–20 ms, inside the region | ≈ 60–220 ms (MirrorMaker 2) |
| Consumer → Centrifugo → device | ≈ 20–40 ms | ≈ 20–40 ms |
| **Total** | **≈ 50–150 ms** | **≈ 100–350 ms** |

## 4. When something fails

| Failure | What happens | Fan impact |
|---|---|---|
| A Centrifugo pod | Its devices reconnect to other pods with jitter and recover missed batches from the channel history | Updates pause for a second or two |
| The region's Centrifugo Redis fails over | Pods reconnect to the new primary. If history was lost, devices are told recovery failed and load a snapshot | Updates pause for a few seconds |
| The active relay | The standby takes over within seconds from the saved positions, so no change is skipped | Updates for that cell's events pause for a few seconds |
| A relay falls behind the stream's cap | Its position has been trimmed: it publishes a reset for that event, screens load a snapshot, and it starts from the newest entry | One snapshot reload |
| A seat-feed consumer pod | Another pod in its consumer group takes its partitions from the last committed offset; a batch processed twice is deduplicated | Updates pause for a few seconds |
| The region's seat-cache Redis | Snapshots are read from the nearest healthy region's seat cache while the consumer rebuilds it from MSK | Snapshots slightly slower |
| MSK or MirrorMaker 2 slows | Screens in the affected regions update later; Reserve and Pay are unaffected. Consumer lag is alarmed above one second | Updates on that continent later |
| The cell moves to its failover region | The Redis copy there is promoted with its seat streams and the relay's positions; the relay starts there and resumes, and every consumer keeps reading the same topics | Updates for that cell's events pause briefly |
| The service in one region | Global Accelerator sends its fans to the next-nearest region; their devices load a snapshot there | Updates slightly slower |
| The service in every region | The app polls availability through the api-gateway | Counts a few seconds stale; booking unaffected |

## 5. Security

- Connection tokens are short-lived, signed by the api-gateway, and checked by Centrifugo with the api-gateway's published public keys; no database call.
- Clients can only subscribe: publishing, presence and history calls from clients are disabled. Personal channels are open only to their own fan.
- Only the seat-feed consumer can add to the region's Centrifugo stream (its own Redis user). Centrifugo's server API stays on the private network behind an API key.
- Channels carry only public seat status and a fan's own hold and payment status, never other personal data.
- The relay reads each cell's Redis as a user that can read only seat streams and write only its positions; MSK topics use IAM authentication and TLS, and every Redis connection uses AUTH and TLS.
- The service changes no booking data: every hold still goes through the api-gateway and the cell's Redis primary, and every sale through payment-service and the database.

## 6. Scaling and capacity

- About 50,000 connections at peak, spread over every region; Centrifugo pods scale on open connections, from Centrifugo's own metrics.
- Each region keeps room for a neighbor region's fans, in case that region fails.
- Centrifugo's Redis is one primary with a replica per region. Open-source Centrifugo doesn't support sharded pub/sub on Redis Cluster, and one Redis primary carries the batched load with room to spare.
- Each relay reads every on-sale event's seat stream in one pass per Redis shard, handles a few thousand changes a second at the peak of a flash on-sale, and publishes about 10 batches a second per hot event, or 5 under extreme load. The consumers scale with the topics' partitions.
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
| **Global Datastore copies of every cell's Redis in every region** | **Not used:** a Global Datastore reaches at most two secondary regions, and each copy must match its primary's size. MSK carries only the seat changes, already runs for database CDC, and grows to more regions |
| **Kinesis, SNS + SQS or EventBridge between regions** | **Not used:** MSK already carries every write shard's CDC to every region, so the seat changes share its clusters, MirrorMaker 2 replication and operations |
| **Pub/sub on each cell's Redis, subscribed to across regions** | **Not used:** a message published while a subscription is down is lost, and each region would hold a connection to every cell. A seat stream relayed through MSK resumes from saved positions and offsets |
| **Redis expiry notifications** | **Not used:** they are fire-and-forget and raised only where the key is deleted, so a restart loses releases. Jobs announce every release ([Redis design §6](../redis/REDIS-DESIGN.md#6-expiry-and-release)) |
| **Centrifugo reading the seat streams or the MSK topics itself** | **Not used:** its consumers expect publish commands, not seat changes, and the seat cache must be updated from the same batches; the relay batches, and one consumer feeds both |
| **NATS as Centrifugo's broker** | **Not used:** no channel history, so no recovery on reconnect |

## 9. Observability

- Centrifugo's Prometheus metrics: connections and subscriptions per pod, messages sent, dropped slow devices, API calls.
- Change-to-screen latency on each continent, measured from the change time carried in each batch.
- The relay's lag from append to MSK; MirrorMaker 2 replication lag and consumer lag per region.
- Recoveries that succeeded versus snapshots loaded; resets published.
- Standby takeovers; Centrifugo stream backlog and consumer errors.
