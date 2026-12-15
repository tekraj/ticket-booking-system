# Real-Time Ticketing Architecture: Centrifugo vs. AWS API Gateway WebSockets

> Why Dhoomdhaam's [websocket-service](websocket-service.md) runs on Centrifugo for on-sales, and where AWS API Gateway WebSockets is still the simpler choice. Part of the [Dhoomdhaam architecture](../../README.md).

## Overview

In high-demand on-sales, such as **FIFA matches**, inventory sells out within **a minute or less**. Seat maps must change on every screen almost as fast as the seats do, so handshake throttling, per-connection broadcast loops and long batching delays (`250–500 ms`) are not acceptable.

**Architectural decision:** we run **[Centrifugo](https://centrifugal.dev)**, an open-source (Apache 2.0) real-time messaging server, on our own EKS clusters in every region. Its **idle cost is higher** than a serverless gateway's, but it fans out a channel message to every subscriber internally, recovers missed messages when a device reconnects, and has no per-message fees, so we batch only as much as bandwidth needs (about 100 ms, stretched to 200 ms under extreme load). For low-traffic environments and smaller events (around **~1,000 concurrent users**), **AWS API Gateway WebSockets** can serve the same feature simply and cost-effectively.

---

## Side by side

| | **Centrifugo** (self-hosted, open source) | **AWS API Gateway WebSockets** (managed) |
|---|---|---|
| **Broadcast to an event's watchers** | Publish once to the event's channel; Centrifugo fans out to every subscriber | No broadcast: one `@connections` call per connection, so 50,000 watchers means 50,000 calls per update |
| **Billing** | Compute and Redis you run; no per-message fee | `$1.00` per million messages and `$0.25` per million connection-minutes; nothing when idle |
| **Missed messages on reconnect** | Built in: channel history, with recovery from the last position, or a clear "not recovered" so the app loads a snapshot | Build it yourself (store messages, track positions) |
| **Client** | Official SDKs (JavaScript and mobile) with reconnect, backoff, token renewal; WebSocket with HTTP-streaming and SSE fallbacks | Plain WebSocket; reconnect and fallbacks are ours to write |
| **Authentication** | Connection tokens checked without a call to us; per-channel permissions; personal channels per user | `$connect` route with a Lambda or IAM authorizer |
| **Limits** | What our pods and Redis can carry; scaled on open connections | Default quota of `500` new connections per second (adjustable), `128 KB` messages / `32 KB` frames, `10-minute` idle timeout, `2-hour` maximum connection |
| **Multi-region** | One cluster per region; no built-in federation, so a small seat-feed consumer in each region feeds it from Amazon MSK, where each cell's relay publishes its seat changes | One API per region; pushes to another region's connections are cross-region API calls |
| **Operations** | Ours: pods, Redis, upgrades, capacity before on-sales | AWS runs it |
| **Idle cost** | Always-on pods, load balancer and Redis in every region | About `$0` |

---

## Why Centrifugo for high-demand ticketing

1. **Multi-region distribution and low latency.**
   - Fans connect from every continent. A Centrifugo cluster in each region keeps every socket close to its fan, and each cell's seat changes cross the ocean once per region, through Amazon MSK, not once per fan.
2. **Sub-minute sellouts without long batching.**
   - During major drops, seats and queue positions change continuously and sell out within seconds to a minute. Holding updates for `250–500 ms` to save per-message fees leaves stale seat maps and wasted clicks on seats already taken. With no per-message fee, we batch only to keep bandwidth sane (about 100 ms, 200 ms under extreme load), and change-to-screen stays at about 50–150 ms near the venue and 100–350 ms on other continents.
3. **Efficient fan-out instead of per-message billing.**
   - A managed gateway bills every message to every connection and has no broadcast, so each seat change becomes one API call and one billed message per watcher. Centrifugo publishes once per channel and fans out inside the cluster.
4. **Recovery we would otherwise build.**
   - Reconnect with backoff, recovery of missed messages from channel history, transport fallbacks and token renewal come with Centrifugo and its SDKs. A custom WebSocket server would need all of them written and maintained by us. Our own code shrinks to the seat-stream relay and the seat-feed consumer.
5. **Pragmatic scope.**
   - Centrifugo does connections, channels, permissions, recovery and metrics. Dhoomdhaam keeps the ticketing logic (sequence numbers and seat streams in the cells' Redis, the batching relay, the MSK consumer and the regional seat caches that serve snapshots) and adds nothing else.

### Trade-offs acknowledged
- **Higher idle cost.** Unlike a pay-per-use gateway that drops toward `$0`, Centrifugo needs **always-on pods, a load balancer and Redis in every region**, even between drops. We accept this for **fast updates**, **multi-region control** and **predictable fan-out** during peak sales.
- **We run it.** Upgrades, capacity before on-sales and the Redis behind each cluster are our responsibility.
- **Open source limits.** Sharded pub/sub on Redis Cluster, push notifications and operation rate limits are Centrifugo PRO (commercial) features; one Redis primary per region carries our load without them.

---

## Handling low traffic (~1,000 concurrent users) with AWS API Gateway WebSockets

When traffic is modest, such as **~1,000 concurrent users** during smaller events, soft launches, staging or regional previews, **AWS API Gateway WebSockets** is a practical low-ops option:

- **Zero idle overhead:** you pay nothing for dedicated WebSocket compute when no event is live.
- **Simple event-driven wiring:** `$connect`, `$disconnect` and custom routes backed by Lambda, with active connection ids stored (for example in DynamoDB) for pushes through `@connections`.
- **Well within quotas:** at `~1,000` concurrent users, the new-connection rate, message size, idle timeout and maximum connection duration rarely become a bottleneck.
- **Cost profile:** connection-minute and message charges stay very low compared with running multi-AZ Centrifugo clusters in every region.
- **What you give up:** recovery on reconnect and fallbacks must be handled in the app, usually by reloading a snapshot on every reconnect, which is fine at this scale.

### When to use which

| Scenario | Recommended approach | Key reason |
| :--- | :--- | :--- |
| **Global or multi-region drops and flash sales (e.g. FIFA)** | **Centrifugo** | Fast pushes (~100 ms batching, 200 ms at most, not `250–500 ms`), a cluster in every region, built-in recovery, no per-message fan-out cost |
| **Small events or low concurrency (~1,000 users)** | **AWS API Gateway WebSockets** | Minimal operations, `$0` when idle, comfortably inside the gateway's quotas |

---
