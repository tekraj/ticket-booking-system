# websocket-service

> Pushes every hold, sale and release to the fans watching an event, on every continent, typically within 100–250 ms. Written in Go, public through AWS Global Accelerator, and changes no data. Part of the [Dhoomdhaam architecture](../../README.md).

| | |
|---|---|
| **Runs as** | Go with plain WebSockets; ≥ 3 pods over 3 AZs on Amazon EKS behind a Network Load Balancer, in every region; scaled on open connections |
| **Public through** | AWS Global Accelerator, which connects each device to its nearest healthy region |
| **Talks to** | Redis pub/sub in every home region (as a subscribe-only user), the Aurora readers in its own region (for snapshots), browsers |
| **Fed by** | "Held" from the [api-gateway](api-gateway.md); "sold", and "freed" after a third failed payment, from [payment-service](payment-service.md); "freed" at hold expiry from the [worker-service](worker-service.md) |

---

## 1. How it works

```mermaid
flowchart LR
  GW["api-gateway<br/>held"] -->|"publish once"| R[("ElastiCache for Redis<br/>home region<br/>one channel per event")]
  PAY["payment-service<br/>sold, freed"] -->|"publish once"| R
  WK["worker-service<br/>freed at expiry"] -->|"publish once"| R
  R -->|"subscribe, same region"| WS1["websocket-service pods<br/>home region"]
  R -->|"subscribe across regions<br/>VPC peering, one ocean crossing"| WS2["websocket-service pods<br/>other regions"]
  WS1 -->|"WebSocket"| F1["Fans near<br/>the home region"]
  WS2 -->|"WebSocket"| F2["Fans on<br/>other continents"]
```

| Step | How it works |
|---|---|
| **Publishing** | Right after a commit, the api-gateway, payment-service or worker-service takes the event's next **sequence number** and publishes the change on that event's Redis channel in one atomic step (sharded pub/sub, so each channel lives on one shard) |
| **Connecting** | The app opens one WebSocket while an event page is open, through Global Accelerator to the nearest healthy region, with a short-lived token from the api-gateway that is checked without a database call. Fans still in the waiting room are not subscribed to seat updates |
| **Subscribing** | A pod subscribes to an event's channel on its home region's Redis while at least one of its fans is watching that event, and unsubscribes when the last one leaves. Pods in other regions reach that Redis over inter-region VPC peering, so a change crosses the ocean once per pod, not once per fan |
| **Fan-out** | The pod gathers changes per event for about 100 ms, encodes each batch once and writes it to every socket watching that event |
| **Missed messages** | Redis pub/sub keeps nothing. A pod that sees a gap in sequence numbers, or whose subscription drops (network blip, Redis failover), reloads the event's seat status from its local Aurora readers and pushes a snapshot. Pods also re-read their watched events every 10 seconds or so and push any difference, so a change whose publish was lost still reaches screens within seconds. A device that sees a gap asks for a snapshot |
| **Slow devices** | Each connection has a small send queue; a device that cannot keep up is disconnected and catches up when it reconnects |
| **Reconnects** | When a pod or region fails, devices reconnect after a short random delay. Each pod keeps the last few seconds of updates per event in memory, so reconnecting devices catch up without touching the database |

## 2. What the WebSocket carries

Changed seats only, never the whole seat plan on every change: a stadium-sized plan sent to 50,000 screens several times a second would be gigabytes per second, while a change is a few bytes per seat.

| Message | Sent to | Carries | When |
|---|---|---|---|
| **Snapshot** | One device | The status of every seat of the event in compact form (only held and sold seats are listed; a few KB even for a stadium), the free count per tier, and the current sequence number | On connect, on reconnect, and after a gap |
| **Seat changes** | Every device watching the event | Each changed seat with its new status (held, sold or free), the new free count per tier, and the sequence number | Batched per event about every 100 ms |

A fan's own hold comes back in the Reserve response, and their payment result from polling the api-gateway; neither travels on the WebSocket.

## 3. From change to screen (p95)

| Step | Fan near the home region | Fan on another continent |
|---|---|---|
| Commit → publish | ≈ 2 ms | ≈ 2 ms |
| Redis pub/sub to the pod | under 1 ms | ≈ 50–100 ms (one ocean crossing) |
| Batching in the pod | up to 100 ms | up to 100 ms |
| Pod → device over WebSocket | ≈ 20–40 ms | ≈ 20–40 ms |
| **Total** | **≈ 50–150 ms** | **≈ 100–250 ms** |

## 4. When something fails

| Failure | What happens | Fan impact |
|---|---|---|
| A pod | Its devices reconnect to other pods after a random delay and catch up from their last sequence number | Updates pause for a second or two |
| A subscription drops (network blip between regions, Redis failover) | The pod resubscribes, reloads the seat status from its local Aurora readers and pushes a snapshot | Updates on that continent pause for a second or two |
| The service in one region | Global Accelerator sends its fans to the next-nearest region | Updates slightly slower |
| The service in every region | The app polls availability through the api-gateway | Counts a few seconds stale; booking unaffected |

## 5. Security

- WebSockets open only with a short-lived token from the api-gateway, over TLS.
- The WebSocket carries only public seat status, never personal data; devices never exchange data with each other.
- Pods connect to other regions' Redis as a subscribe-only user, over encrypted inter-region VPC peering.
- The service changes no data: every booking still goes through the api-gateway, the Redis locks and the database.

## 6. Scaling and capacity

- About 50,000 connections at peak, spread over every region; each pod holds tens of thousands.
- Each region keeps room for a neighbor region's fans, in case that region fails.
- Redis carries one message per change per subscribed pod: a few thousand a second at the peak of a flash on-sale.
- Capacity is raised before every scheduled on-sale, in the regions its fans come from.

## 7. Alternatives considered for the cross-region broadcast

| Option | How it works | In Dhoomdhaam |
|---|---|---|
| **Redis pub/sub** (ElastiCache) | Sub-millisecond inside a region; remote pods subscribe to the home region's channels, so a change crosses the ocean once with no extra hop. Keeps no messages, so gaps are healed from Aurora | **Used** |
| **Kafka** (Amazon MSK) **with MSK Replicator** | A few milliseconds inside a region; durable and replayable. MSK Replicator copies topics between regions in batches, adding its own delay on top of the distance | **Not used:** slower across regions, and nothing else in Dhoomdhaam needs a message broker |
| **Amazon Kinesis Data Streams** | Durable stream; about 70 ms to a consumer with enhanced fan-out, around 200 ms by polling. No built-in copy between regions | **Not used:** slower than Redis, with no cross-region copy |
| **Amazon SNS with SQS queues per region** | Managed broadcast; queues in other regions can subscribe to a topic | **Not used:** consumers poll their queues, which adds delay |
| **Amazon EventBridge** (cross-region event bus) | Routes business events between regions with rules and retries | **Not used:** built for integration between systems, not sub-second broadcasts |
| **AWS AppSync Events** | Managed WebSocket pub/sub straight to browsers | **Not used:** regional, with less control over batching, sequence numbers and snapshots; a candidate if we stop running our own WebSocket servers |
| **NATS supercluster** on EKS | Sub-millisecond pub/sub; gateways forward messages only to regions with subscribers | **Not used:** a good fit, but one more cluster to run |

## 8. Observability

- Open WebSockets per region and pod; subscriptions per pod.
- Change-to-screen latency on each continent, measured from the commit time carried in each message.
- Gaps healed by snapshots, differences found by the regular re-read, slow devices disconnected.
