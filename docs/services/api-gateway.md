# api-gateway

> The only public HTTP entry point of Dhoomdhaam. It answers every query, takes holds itself, and forwards payments and payment-provider webhooks to payment-service. Part of the [Dhoomdhaam architecture](../../README.md).

| | |
|---|---|
| **Runs as** | Node.js + TypeScript, tRPC plus a few plain HTTPS routes; ≥ 3 stateless pods over 3 AZs on Amazon EKS, in every region |
| **Public through** | Amazon CloudFront (with AWS WAF) → Application Load Balancer |
| **Talks to** | Redis (ElastiCache), Aurora readers and writer (through RDS Proxy), [payment-service](payment-service.md), catalog-service, each cell's write lease (ARC) |
| **Background work** | After each hold commits, queues a timer message on SQS delayed to the hold's expiry; the [worker-service](worker-service.md) acts on it. A hold needs no outbox entry: if the message is lost, the worker-service's sweeper frees the hold within a minute |
| **Publishes** | "Held" seat changes on Redis pub/sub, pushed to fans by the [websocket-service](websocket-service.md) |

---

## 1. Responsibilities

| Area | What the gateway does |
|---|---|
| **Authentication** | Verifies the fan's short-lived session token on every request (signed with a multi-region KMS key, so any region can check and renew it) |
| **Protection** | Rate limits per user and per IP, the waiting room and its admission tokens, idempotency keys, and one action at a time per fan and event |
| **Queries** | Answers every query from the Aurora readers in its own region; public queries are also cached at the edge for one second |
| **Holds** | Takes holds itself: seat locks in Redis, one Aurora transaction, a timer message for the hold's expiry, and a "held" message with the expiry time to every watching screen |
| **Payments** | Forwards Pay requests and provider webhooks to payment-service, and answers payment status polls from Redis. It holds no payment logic |
| **Routing** | Accepts writes only for events its region owns, and refuses a misrouted write with the correct region |
| **WebSocket tokens** | Issues the short-lived connection token the app uses to connect to the [websocket-service](websocket-service.md) (Centrifugo), and publishes the public keys Centrifugo checks it with |

## 2. Interface

| Kind | Operations | Served in |
|---|---|---|
| tRPC queries | Event list and event page, seat status and per-tier counts, my bookings, waiting-room position | The fan's nearest region |
| tRPC mutations | Reserve, Pay | The event's cell, in its active region |
| tRPC query | Payment status, polled while a payment is confirming | The event's cell, in its active region |
| Plain HTTPS routes | Provider webhooks (one route per provider), health checks | Any region; webhooks are stored in the region's inbox and forwarded to the payment's cell |

## 3. Request pipeline

Every request passes the same steps, in order:

1. **CloudFront:** AWS WAF and Bot Control, then edge routing: queries go to the nearest region; Reserve, Pay and payment status go to the event's cell, named in the event id, whose Route 53 name points at the cell's active region.
2. **Authenticate** the token.
3. **Rate limit** in Redis.
4. **Write-lease check** for writes: this region must hold the event's cell's write lease, renewed every few seconds from ARC; a region that can't renew it stops writing.
5. **Handler**, with a deadline on every downstream call. Results reach the app as clear outcomes: held, just taken, sold out, hold expired, or try again.

---

## 4. Reserve flow

```mermaid
sequenceDiagram
  autonumber
  participant UI as React app
  participant GW as api-gateway
  participant RD as Redis
  participant DB as Aurora writer
  Note over UI,GW: one trip to the event's cell, through the nearest CloudFront edge
  UI->>GW: reserve A12 + 2 GA, idempotency key (button disabled)
  GW->>RD: rate limit, idempotency check, lock seats as processing (1 min)
  RD-->>GW: new request, seats locked
  GW->>DB: one transaction: claim seats if still free, hold for 10 min
  DB-->>GW: held
  GW->>RD: lock becomes the 10-minute hold lock, publish "held" with the expiry time
  Note over GW: queue a timer message on SQS, delayed to the expiry
  GW-->>UI: seats held for 10 minutes
```

**In the app.** "Reserve" is disabled from the first click until the answer arrives, and the action carries an idempotency key that is reused if the app retries. This stops most accidental double clicks before they leave the browser; the server steps below are the guarantee.

**In the gateway:**

1. **Check.** Redis checks the rate limit, the admission token (during an on-sale) and the idempotency key. A repeat gets "in progress" or the stored result.
2. **Lock.** One atomic Redis script locks every chosen seat for **1 minute** as *processing*, naming the request; all or nothing across tiers. For GA, it takes the requested number of free tickets from the tier's pool; the pool records each hold's expiry, so tickets of an expired hold count as free before they are returned. A seat that is already locked ends the request at once: the fan is told it is taken, with the nearest free alternatives, and the seat greys out on their screen if it had not already.
3. **Write.** One Aurora transaction claims the seats only if they are still free (`AVAILABLE`, or held by a hold that has expired with no payment in progress) and records the hold as `HELD` for **10 minutes**, with the idempotency key, which must be unique. The expiry time is stored with the hold, so the seat is free again at that moment even if no job ever runs.
4. **Settle the lock.** In one step: on success the processing lock becomes the **10-minute hold lock**; if the claim failed it is deleted, and the fan is told the seat is taken (a GA request is filled with other free tickets straight from the database). Either way, the gateway changes the lock only if it still names this request, so a slow request can never touch another fan's lock.
5. **Finish.** Publish "held" with the expiry time on the event's Redis channel, queue the hold's timer message on SQS (delayed to the expiry; see [worker-service §3](worker-service.md#3-hold-expiry-freeing-seats-that-were-not-paid)), store the result under the idempotency key, and return the hold to the app.

### Seat lock lifecycle

| When | What happens to the lock |
|---|---|
| Reserve starts | Locked for 1 minute as *processing*, naming the request |
| The hold is written | The lock becomes the 10-minute hold lock, in the same step that ends the processing state |
| The database claim fails (rare, after a Redis failover) | The lock is deleted at once |
| The gateway crashes after locking | No hold exists; the processing lock expires within a minute, and the audit returns any GA ticket to the pool |
| A payment starts processing | Nothing yet: a hold with a payment in progress never counts as expired. If the payment is still processing at expiry, the worker-service extends the hold and its lock by 5 minutes, at most twice |
| The payment succeeds | The seat is `SOLD` in the database; the lock simply expires with the hold |
| The third failed payment | Payment-service frees the seat in the database **first**, then deletes the lock (a GA ticket returns to the pool) and publishes "freed" |
| The hold expires unpaid | The lock expires on its own, Reserve already treats the hold as free, and screens grey the seat back in from their own timers. Within seconds the worker-service's timer frees the seat in the database, deletes any lock still naming the hold, and publishes "freed" |

### When something fails

| Failure | What the gateway does |
|---|---|
| Redis unavailable | Reserves fall back to the database alone (row locks in `SKIP LOCKED` mode) at a lower admission rate; the rate limiter falls back to per-pod limits. Locks and pools are rebuilt from the database before Redis is used again |
| A pod crashes after locking | The processing lock expires within a minute; the fan's retry with the same key is safe |
| A pod crashes after the database write | The hold was committed with its expiry time, so the seats return to sale on time even if the timer message was never sent (the sweeper frees the row within a minute); the fan's retry with the same key returns the existing hold |
| Aurora writer failover (about 30 s) | Reserves answer "try again"; retries with the same key are safe |
| A write reaches the wrong region | Refused with the correct region |

---

## 5. Payments, payment status and webhooks

The gateway forwards; [payment-service](payment-service.md) decides.

- **Pay.** The gateway checks the token and rate limit and forwards the request, with its idempotency key, to payment-service in the event's cell over an internal call (HTTP or gRPC with mTLS), with a deadline of a few seconds and a circuit breaker. The answer, the payment `PROCESSING` and the provider's client secret, comes back in about 150–300 ms.
- **Payment status.** While the app shows "Confirming your payment…", it polls every 1.5–3 seconds. The gateway answers from the payment's status in Redis in about 2 ms; if that entry is missing (for example, after a Redis failover), it asks payment-service, which reads Aurora. If a payment is still `PROCESSING` after 15 seconds of polling, the gateway asks payment-service once to check it with the provider, and the following polls show the result.
- **Webhooks.** One plain HTTPS route per provider. The gateway checks the signature on the raw bytes, stores the request unchanged in its region's inbox (Amazon SQS) and answers at once. A relay forwards it to payment-service in the payment's cell, named in the payment's metadata and resolved through the cell's Route 53 name, so it follows a failover; payment-service checks the signature again. AWS WAF limits these routes to the providers' published address ranges where they exist.

## 6. Queries

- Every query goes through the RDS Proxy read endpoint to the Aurora readers in the gateway's own region. Public queries (event page, seat map, counts) are cached at the edge for one second; personal queries are never cached.
- Events whose cell is in this region are read from its own readers; other events from their cell's local read-only copy, usually less than a second behind.
- Lists that span events homed in different regions (the catalog, "my bookings") read each cell's local copy and merge the results.
- Counts are for display only: the seat locks decide who may *try* for a seat, and the database confirms every claim.

## 7. Waiting room

- Hot on-sales start in a waiting room kept in the event's cell, so fans from every country share one queue. It also switches on by itself when an event's demand passes what its cell can take.
- Each fan's place is a signed token held by the app, so a queue lost with Redis or in a failover is rebuilt in the same order as apps reconnect.
- Fans who arrive before the start get a random place, so refreshing doesn't help.
- About 300 fans per second are admitted; the rate adapts every few seconds to database latency and error rates, and admissions stop during a writer or cell failover and ramp back up after it.
- Each admitted fan gets a signed admission token bound to their user and the event; Reserve requires it.
- Fans in the waiting room query nothing else and are not subscribed to seat updates.

## 8. Idempotency and duplicates

| Guard | How it works |
|---|---|
| **Idempotency key** | Generated by the app when the button is pressed and reused on retries. Claimed atomically in Redis (set-if-absent, 24 h): the first request proceeds, a repeat while it runs gets "in progress", a later repeat gets the stored result |
| **Database backstop** | The key is stored with the hold and must be unique, a fan can have only one active hold per event, and a seat can have only one owner. A retry after a Redis failover finds the existing hold instead of creating another |
| **One action at a time** | A short per-fan, per-event lock blocks a second Reserve while the first is still running, even with a different key |

## 9. Scaling and resilience

- **Stateless pods**, scaled out by the Horizontal Pod Autoscaler on CPU and request rate, and raised before every scheduled on-sale.
- **Bulkheads:** separate connection pools and pod groups for queries, holds and webhooks, so one busy path cannot starve another.
- **Deadlines, retries and circuit breakers** on every call to Redis, Aurora and payment-service.
- **Load shedding:** history and analytics first, then availability polls. Holds, payments, payment status and webhooks are never shed.

## 10. Observability

- Rate, errors and duration for every procedure and route.
- Holds per second, lost seat races, idempotent repeats, one-action-at-a-time rejections.
- Fallbacks to the database-only path, misrouted writes, webhook forwarding failures.
- Traces from the browser through the gateway into Redis, Aurora and payment-service, continued by the worker-service's jobs.
