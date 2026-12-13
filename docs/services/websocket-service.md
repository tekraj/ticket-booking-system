# websocket-service

> Pushes every hold, sale and release to the fans watching an event, on every continent, typically within 100–250 ms, and tells each fan about their own hold. Built on **[Centrifugo](https://centrifugal.dev)**, an open-source real-time messaging server, with a small **seat-feed relay** that feeds it. Public through AWS Global Accelerator, and changes no data. Part of the [Dhoomdhaam architecture](../../README.md).

| | |
|---|---|
| **Runs as** | Per region: a Centrifugo v6 cluster (open source, Apache 2.0) of ≥ 3 pods over 3 AZs on Amazon EKS behind a Network Load Balancer, with its own Redis (ElastiCache, multi-AZ) for fan-out between pods and channel history; and the seat-feed relay (Node.js), one active replica with a standby |
| **Public through** | AWS Global Accelerator, which connects each device to its nearest healthy region |
| **Talks to** | Each cell's pub/sub Redis (the relay, as a subscribe-only user), the region's Centrifugo Redis, the Aurora readers in its own region (the relay's regular re-read), browsers |
| **Fed by** | "Held" from the [api-gateway](api-gateway.md); "sold", and "freed" after a third failed payment, from [payment-service](payment-service.md); "freed" at hold expiry and "extended" while a payment is processing from the [worker-service](worker-service.md) |
| **Why Centrifugo** | [AWS API Gateway WebSockets vs Centrifugo](aws-api-websocket-vs-centrifugo.md) |

---

## 1. How it works

```mermaid
flowchart LR
  GW["api-gateway<br/>held"] -->|"publish once"| R[("Cell's pub/sub Redis<br/>one feed per cell")]
  PAY["payment-service<br/>sold, freed"] -->|"publish once"| R
  WK["worker-service<br/>freed, extended"] -->|"publish once"| R
  R -->|"subscribe, same region"| RL1["seat-feed relay<br/>home region"]
  R -->|"subscribe across regions<br/>Cloud WAN, one ocean crossing"| RL2["seat-feed relay<br/>other regions"]
  RL1 -->|"Redis Stream, batched<br/>per event ~100 ms"| C1["Centrifugo cluster<br/>+ its Redis"]
  RL2 -->|"Redis Stream, batched"| C2["Centrifugo cluster<br/>+ its Redis"]
  C1 -->|"WebSocket"| F1["Fans near<br/>the home region"]
  C2 -->|"WebSocket"| F2["Fans on<br/>other continents"]
```

| Step | How it works |
|---|---|
| **Publishing** | Right after a commit, the api-gateway, payment-service or worker-service takes the event's next **sequence number** and publishes the change on its cell's feed in Redis, in one atomic step. Publishers know nothing about Centrifugo |
| **Relaying** | The seat-feed relay in every region subscribes to the feed of every cell, so a change crosses the ocean once per region, not once per fan. Centrifugo has no cross-region federation, so this relay is what makes each regional cluster complete |
| **Batching** | The relay gathers changes per event for about 100 ms and adds each batch, as a publish command, to its own region's **Centrifugo Redis Stream**. Centrifugo's Redis Stream consumer reads the stream and publishes each batch into the event's channel. Every command carries an idempotency key made from the event and the batch's last sequence number, so an entry processed twice is never delivered twice. Centrifugo pods take entries in parallel, so batches can arrive out of order: screens apply a seat change only if its sequence number is newer than the one they hold |
| **Fan-out** | Centrifugo stores the batch in the event's channel history and sends it, through its Redis, to every pod with fans watching that event, which write it to each socket |
| **Connecting** | The app opens one connection with Centrifugo's JavaScript SDK while an event page is open: WebSocket, with HTTP-streaming or SSE as fallbacks, through Global Accelerator to the nearest healthy region. It carries a short-lived connection token from the api-gateway, which the SDK renews before it expires. Fans still in the waiting room are not subscribed to seat updates |
| **Recovering** | Each event channel keeps about a minute of history. A device that reconnects to the same region sends its last position and gets every batch it missed, in order. If that isn't possible (a different region, or history expired), Centrifugo says so, and the app loads a snapshot from the api-gateway, then applies only batches with a higher sequence number |
| **Re-reading** | Every 10 seconds or so, the relay re-reads the seat status of events with active channels from its local Aurora readers and publishes any difference, so a change whose publish was lost still reaches screens within seconds |
| **Slow devices** | Centrifugo disconnects a device whose send queue overflows; it recovers on reconnect |
| **Reconnects** | The SDK reconnects with backoff and random jitter, so a failed pod or region doesn't trigger a reconnect storm |

## 2. What it carries

Changed seats only, never the whole seat plan on every change: a stadium-sized plan sent to 50,000 screens several times a second would be gigabytes per second, while a change is a few bytes per seat.

| Channel | Who can subscribe | Carries | When |
|---|---|---|---|
| **Event seats**, one per event | Any connected fan (public data, no subscription token) | Each changed seat with its new status (held with its expiry time, sold or free), the new free count per tier, and the sequence number | Batched per event about every 100 ms |
| **Personal**, one per fan | Only that fan (a user-limited channel) | Their own hold: extended, expired, sold | When it happens |

The **snapshot** (every held and sold seat in compact form, a few KB even for a stadium, with the free count per tier and the current sequence number) is a public query to the api-gateway, cached at the edge for one second. A fan's own hold also comes back in the Reserve response, and their payment result from polling the api-gateway.

## 3. From change to screen (p95)

| Step | Fan near the home region | Fan on another continent |
|---|---|---|
| Commit → publish | ≈ 2 ms | ≈ 2 ms |
| Cell's Redis → relay | under 1 ms | ≈ 50–100 ms (one ocean crossing) |
| Batching in the relay | up to 100 ms | up to 100 ms |
| Relay → Centrifugo → device | ≈ 20–40 ms | ≈ 20–40 ms |
| **Total** | **≈ 50–150 ms** | **≈ 100–250 ms** |

## 4. When something fails

| Failure | What happens | Fan impact |
|---|---|---|
| A Centrifugo pod | Its devices reconnect to other pods with jitter and recover missed batches from the channel history | Updates pause for a second or two |
| The region's Centrifugo Redis fails over | Pods reconnect to the new primary; if history was lost, devices are told recovery failed and load a snapshot | Updates pause for a few seconds |
| The active relay | The standby takes over within seconds; screens see a jump in sequence numbers and load a snapshot | Updates pause for a few seconds |
| The relay's subscription to a cell drops (network blip between regions, Redis failover) | It resubscribes and publishes corrections from its next re-read | Updates on that continent pause briefly |
| The service in one region | Global Accelerator sends its fans to the next-nearest region; their devices load a snapshot there | Updates slightly slower |
| The service in every region | The app polls availability through the api-gateway | Counts a few seconds stale; booking unaffected |

## 5. Security

- Connection tokens are short-lived, signed by the api-gateway, and checked by Centrifugo with the api-gateway's published public keys; no database call.
- Clients can only subscribe: publishing, presence and history calls from clients are disabled. Personal channels are open only to their own fan.
- Only the relay can add to the region's Centrifugo stream (its own Redis user). Centrifugo's server API stays on the private network behind an API key.
- Channels carry only public seat status and a fan's own hold, never other personal data.
- The relay connects to other regions' Redis as a subscribe-only user, over encrypted AWS Cloud WAN links; Centrifugo's Redis uses AUTH and TLS.
- The service changes no data: every booking still goes through the api-gateway, the Redis locks and the database.

## 6. Scaling and capacity

- About 50,000 connections at peak, spread over every region; Centrifugo pods scale on open connections, from Centrifugo's own metrics.
- Each region keeps room for a neighbor region's fans, in case that region fails.
- Centrifugo's Redis is one primary with a replica per region. Open-source Centrifugo doesn't support sharded pub/sub on Redis Cluster, and one shard carries the batched load with room to spare.
- Each relay handles a few thousand changes a second at the peak of a flash on-sale and publishes about 10 batches a second per hot event.
- Capacity is raised before every scheduled on-sale, in the regions its fans come from.

## 7. Open source and PRO

Everything above uses open-source Centrifugo. Centrifugo PRO (a commercial license) adds features to consider later:

| PRO feature | When it would help |
|---|---|
| Sharded pub/sub on Redis Cluster | If one Redis shard per region is no longer enough |
| Push notifications | To send hold and ticket notices to closed apps without a separate push service |
| Per-operation rate limits, analytics and tracing | Finer abuse control and observability |

## 8. Alternatives considered

| Option | In Dhoomdhaam |
|---|---|
| **AWS API Gateway WebSockets** | **Not used** for on-sales: per-message billing, no broadcast (one call per connection) and handshake limits. See [AWS API Gateway WebSockets vs Centrifugo](aws-api-websocket-vs-centrifugo.md) |
| **A custom Go WebSocket server** | **Not used:** reconnect recovery, client SDKs, transport fallbacks, token renewal and metrics would all be ours to build and maintain |
| **AWS AppSync Events** | **Not used:** managed and regional, with less control over batching, recovery and snapshots |
| **Kafka, Kinesis, SNS + SQS or EventBridge between regions** | **Not used:** slower across regions than one Redis subscription per region, or built for integration rather than sub-second broadcasts |
| **NATS as Centrifugo's broker** | **Not used:** no channel history, so no recovery on reconnect |

## 9. Observability

- Centrifugo's Prometheus metrics: connections and subscriptions per pod, messages sent, dropped slow devices, API calls.
- Change-to-screen latency on each continent, measured from the commit time carried in each batch.
- Recoveries that succeeded versus snapshots loaded; corrections published by the relay's re-read.
- Relay lag per cell and standby takeovers; Centrifugo stream backlog and consumer errors.
