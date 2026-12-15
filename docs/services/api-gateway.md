# api-gateway

> The only public HTTP entry point of Dhoomdhaam. It answers every query from its region's read database and seat-cache Redis, takes holds itself in the event's cell's Redis, runs the admin panel's catalog operations, and forwards payments and payment-provider webhooks to payment-service. Part of the [Dhoomdhaam architecture](../../README.md).

| | |
|---|---|
| **Runs as** | Node.js + TypeScript, tRPC plus a few plain HTTPS routes; ≥ 3 stateless pods over 3 AZs on Amazon EKS, in every region |
| **Public through** | Amazon CloudFront (with AWS WAF) → Application Load Balancer |
| **Talks to** | The primary of each cell's Redis, in the cell's active region, for holds; its own region's seat-cache Redis, fed from Amazon MSK, for snapshots and payment status ([Redis design](../redis/REDIS-DESIGN.md)); the regional rate-limit Redis; its region's read database (one Reader Endpoint); for admin catalog operations, the Catalog database writer and the event's write shard (through RDS Proxy); [payment-service](payment-service.md), identity-service, each cell's write lease (ARC). It writes no booking or payment data |
| **Background work** | After each hold, queues a timer message on SQS delayed to the hold's expiry; the [worker-service](worker-service.md) acts on it. If the message is lost, the worker-service's sweeper clears the hold within a minute |
| **Publishes** | "Held" seat changes, appended to the event's seat stream by the hold script itself, relayed through Amazon MSK and pushed to fans by the [websocket-service](websocket-service.md) |

---

## 1. Responsibilities

| Area | What the gateway does |
|---|---|
| **Authentication** | Verifies the fan's short-lived ES256 session token, issued by identity-service, on every request (signed with a multi-region KMS key, so any region can check it locally) |
| **Protection** | Rate limits per user and per IP, the waiting room and its admission tokens, idempotency keys, and one action at a time per fan and event |
| **Queries** | Answers every query from its region's read database, which holds every shard's data, and live seat status from its region's seat-cache Redis; public queries are also cached at the edge for one second |
| **Holds** | Takes holds itself, in the primary of the event's cell's Redis only: one script, which also appends "held" with the expiry time to the event's seat stream, and a timer message for the hold's expiry. A hold reaches the database only when its fan pays, through payment-service |
| **Payments** | Forwards Pay requests and provider webhooks to payment-service, and answers payment status polls from its own region's seat-cache Redis. It holds no payment logic |
| **Routing** | Takes holds and forwards payments only for cells whose write lease its region holds, and refuses a misrouted request with the correct region |
| **WebSocket tokens** | Issues the short-lived connection token the app uses to connect to the [websocket-service](websocket-service.md) (Centrifugo), and publishes the public keys Centrifugo checks it with |
| **Admin catalog** | Serves the admin panel, for the `ADMIN` role only: venues, seat maps, performers and genres in the Catalog database; events and tiers, assigned to the cell nearest the venue (`us`, `eu`, `ap`), with their tickets generated in that cell's write shard; blocking and releasing seats ([database design §7](../database/DATABASE-DESIGN.md#7-admin-building-a-seat-plan)) |

## 2. Interface

| Kind | Operations | Served in |
|---|---|---|
| tRPC queries | Event list and event page, seat status and per-tier counts, my bookings, waiting-room position | The fan's nearest region |
| tRPC mutations | Reserve, Pay | The event's cell, in its active region |
| tRPC query | Payment status, polled while a payment is confirming | The fan's nearest region, from its seat-cache Redis |
| tRPC admin queries and mutations | Venues, seat maps, events, tiers, publishing, blocking seats | The admin's nearest region; catalog writes go to the Catalog writer in `us-east-1`, event setup to the event's write shard |
| Plain HTTPS routes | Provider webhooks (one route per provider), health checks | Any region; webhooks are stored in the region's inbox and forwarded to the payment's cell |

## 3. Request pipeline

Every request passes the same steps, in order:

1. **CloudFront:** AWS WAF and Bot Control, then edge routing: queries and payment-status polls go to the nearest region; Reserve and Pay go to the event's cell, named in the request path (for example `/events/us/…`), whose Route 53 name points at the cell's active region.
2. **Authenticate** the token.
3. **Rate limit** in Redis.
4. **Write-lease check** for Reserve and Pay: this region must hold the event's cell's write lease, renewed every few seconds from ARC; a region that can't renew it stops writing.
5. **Handler**, with a deadline on every downstream call. Results reach the app as clear outcomes: held, some selected seats held by another fan (confirm whether to continue without them), the whole selection unavailable (a tRPC `CONFLICT`), just taken (a tRPC `CONFLICT`, HTTP 409, with alternatives), sold out, hold expired, or try again.

---

## 4. Reserve flow

Reserve is **authoritative in the event's cell**: reads are served in the fan's own region, but a hold is always taken in the primary of the event's cell's Redis, which only the cell's active region can write. Two fans on different continents therefore race in one place. Reserve writes no database: the hold lives in the cell's Redis until the fan pays.

```mermaid
sequenceDiagram
  autonumber
  participant UI as React app
  participant GW as api-gateway
  participant RD as Cell's Redis primary
  participant Q as SQS
  Note over UI,GW: one trip to the event's cell, through the nearest CloudFront edge
  UI->>GW: reserve A12 + 2 GA, idempotency key (button disabled)
  GW->>RD: check requested seat holds
  RD-->>GW: A12 held by another fan
  GW-->>UI: A12 unavailable; confirm continuing without it
  UI->>GW: confirm remaining available tickets
  GW->>RD: one script: idempotency, limits, hold every remaining ticket for 10 min,<br/>append "held" to the event's seat stream
  RD-->>GW: held, with the hold id and expiry
  GW->>Q: timer message, delayed to the expiry
  GW-->>UI: seats held for 10 minutes
```

**In the app.** "Reserve" is disabled from the first click until the answer arrives, and the action carries an idempotency key that is reused if the app retries. When Redis reports selected seats held by another fan, the app greys them out and asks whether to continue with the remaining seats. This stops most accidental double clicks before they leave the browser; the server steps below are the guarantee.

**In the gateway:**

1. **Check.** The rate limit is checked, then the requested seat keys in the cell's Redis, before any other read. If some selected seats are held by another fan while other requested tickets remain available, it returns the held seat IDs and expiries for confirmation. If the entire requested selection is held, the request returns a `CONFLICT` instead. During an on-sale, the admission token is also checked.
2. **Hold.** After confirmation, one atomic Redis script in the event's cell, about 2 ms:
   - claims the idempotency key: a repeat gets "in progress" or the hold already taken;
   - refuses a second active hold by the fan for this event, and more than 8 tickets counting those the fan has already bought;
   - holds every chosen seat for **10 minutes**, all or nothing across tiers, naming the hold, only if the seat is neither held nor sold. For GA, it takes the requested number of free tickets from the tier's pool; the pool records each hold's expiry, so tickets of an expired hold count as free before they are returned;
   - records the hold (fan, tickets, tier prices, expiry) and adds it to the event's expiry index;
   - appends "held", with the expiry time and the event's next sequence number, to the event's seat stream, which the seat-stream relay carries through Amazon MSK to every region for the [websocket-service](websocket-service.md).
3. **Race.** The precheck is not a lock. If another fan wins after the check, the atomic script holds nothing. Redis reports newly held seats for confirmation when other requested tickets remain; if nothing remains available, the request returns a `CONFLICT`. A sold seat or a conflict with no active hold returns "just taken" as a `CONFLICT` (HTTP 409) with the nearest free seats in the same tier.
4. **Finish.** Queue the hold's timer message on SQS (delayed to the expiry; see [worker-service §3](worker-service.md#3-hold-expiry-freeing-seats-that-were-not-paid)), and return the hold to the app.

A fan far from the event's cell pays one ocean crossing (≈ 300 ms) for a hold that no other region can contradict.

### Seat hold lifecycle

| When | What happens to the hold |
|---|---|
| Reserve | Held for 10 minutes in the cell's Redis, naming the hold; nothing is in the database |
| The fan pays | payment-service marks the hold as checking out, only while it is still valid, and claims its seats in the database in one transaction: the booking `HELD`, with the hold's id. From then on the hold doesn't expire by itself; the booking decides |
| A payment is still processing at expiry | The worker-service extends the booking and the hold by 5 minutes, at most twice, with a new 5-minute timer each time |
| The payment succeeds | The seats are `SOLD` in the database, then marked sold in Redis for good, so no later Reserve can hold them |
| The third failed payment | payment-service frees the seats in the database **first**, then runs the free script, which removes the hold if it still names this booking (a GA ticket returns to the pool) and appends "freed" to the seat stream |
| It expires before the fan pays | From that second it counts as free to every script and every region's reads, and screens grey the seats back in from their own timers. Within seconds the worker-service's timer removes it (a GA ticket returns to the pool), appends "freed" to the seat stream and tells the fan |
| It expires after a failed or abandoned payment | The worker-service's timer frees the seats in the database, then runs the free script, which removes the hold and appends "freed" |
| Redis loses it (taken in a failover's last second) | If the fan had not yet paid, it is gone: Pay answers "hold expired" and the fan picks again. If they had, the booking is in the database and its hold is rebuilt into Redis |

### When something fails

| Failure | What the gateway does |
|---|---|
| A primary node of the cell's Redis fails over | Reserve pauses for a few seconds. Holds taken in the last moment may be lost, and their fans pick again; the database claim at Pay stops any seat being sold twice |
| The cell's Redis unavailable for longer | Reserve takes the hold straight in the database (payment-service's claim, taken early, with `SKIP LOCKED` for GA) at a lower admission rate; the rate limiter falls back to per-pod limits. Redis is rebuilt from the database before it is used for holds again |
| A pod crashes after the script | The hold exists; the fan's retry with the same key returns it. If the timer message was never sent, the sweeper finds the hold in the cell's expiry index within a minute |
| Aurora writer failover (about 30 s) | Reserve continues: it doesn't use the database. Pay answers "try again" |
| The region's seat-cache Redis or read database is unavailable or lagging | Snapshots, payment-status polls and queries go to the nearest healthy region's cluster until it is back; Reserve and Pay are unaffected |
| A hold reaches the wrong region | Refused with the correct region |

---

## 5. Payments, payment status and webhooks

The gateway forwards; [payment-service](payment-service.md) decides.

- **Pay.** The gateway checks the token and rate limit and forwards the request, with its idempotency key, to payment-service in the event's cell over an internal call (HTTP or gRPC with mTLS), with a deadline of a few seconds and a circuit breaker. The answer, the payment `PROCESSING` and the provider's client secret, comes back in about 150–300 ms.
- **Payment status.** While the app shows "Confirming your payment…", it polls every 1.5–3 seconds. The gateway answers from the payment's status in its own region's seat-cache Redis, relayed through Amazon MSK, in about 2 ms, so polls never cross an ocean. A status not yet relayed (in the second after Pay) reads as processing; if it is still missing after that (for example, after a Redis failover), the gateway asks payment-service, which reads Aurora. If a payment is still `PROCESSING` after 15 seconds of polling, the gateway asks payment-service once to check it with the provider, and the following polls show the result.
- **Webhooks.** One plain HTTPS route per provider. The gateway checks the signature on the raw bytes, stores the request unchanged in its region's inbox (Amazon SQS) and answers at once. A relay forwards it to payment-service in the payment's cell, named in the payment's metadata and resolved through the cell's Route 53 name, so it follows a failover; payment-service checks the signature again. AWS WAF limits these routes to the providers' published address ranges where they exist.

## 6. Queries

- Every query goes to the gateway's own region's **read database** (1 provisioned reader + 1 Serverless v2 reader behind one Reader Endpoint), which holds every shard's data, the catalog and public user profiles, fed through Amazon MSK and typically about a second behind. Public queries (event page, seat map, counts) are cached at the edge for one second; personal queries are never cached.
- Lists that span shards (the event list, search, "my bookings") are single queries: nothing is merged in the gateway.
- Live seat status (the seat-map snapshot and the free count per tier on the event page) comes from the event's **seat state** in the gateway's own region's seat-cache Redis, because holds not yet paid for are in no database ([Redis design](../redis/REDIS-DESIGN.md)).
- Counts are for display only: the cell's Redis decides who holds a seat, and the database confirms every claim at Pay.

## 7. Waiting room

- Hot on-sales start in a waiting room kept in the event's cell, so fans from every country share one queue. It also switches on by itself when an event's demand passes what its cell can take.
- Each fan's place is a signed token held by the app, so a queue lost with Redis or in a failover is rebuilt in the same order as apps reconnect.
- Fans who arrive before the start get a random place, so refreshing doesn't help.
- About 300–500 fans per second are admitted; the rate adapts every few seconds to database latency and error rates, and admissions stop during a writer or cell failover and ramp back up after it, since admitted fans go on to pay.
- Each admitted fan gets a signed admission token bound to their user and the event; Reserve requires it.
- Fans in the waiting room query nothing else and are not subscribed to seat updates.

## 8. Idempotency and duplicates

| Guard | How it works |
|---|---|
| **Idempotency key** | Generated by the app when the button is pressed and reused on retries. Claimed atomically by the hold script (set-if-absent, 24 h): the first request proceeds, a repeat while it runs gets "in progress", a later repeat gets the hold already taken |
| **Database backstop** | At Pay, the booking takes the hold's id as its key, a fan can have only one active booking per event, and a seat only one owner. A retried checkout finds the existing booking instead of creating another |
| **One action at a time** | A short per-fan, per-event lock blocks a second Reserve while the first is still running, even with a different key |

## 9. Scaling and resilience

- **Stateless pods**, scaled out by the Horizontal Pod Autoscaler on CPU and request rate, and raised before every scheduled on-sale.
- **Bulkheads:** separate connection pools and pod groups for queries, holds and webhooks, so one busy path cannot starve another.
- **Deadlines, retries and circuit breakers** on every call to Redis, Aurora and payment-service.
- **Load shedding:** history and analytics first, then availability polls. Holds, payments, payment status and webhooks are never shed.

## 10. Observability

- Rate, errors and duration for every procedure and route.
- Holds per second, lost seat races (409s), holds that reach Pay, idempotent repeats, one-action-at-a-time rejections.
- Fallbacks to the database-only path, misrouted writes, webhook forwarding failures.
- Traces from the browser through the gateway into Redis, the read database and payment-service, continued by the worker-service's jobs.
