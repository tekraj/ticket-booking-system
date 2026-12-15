# worker-service

> Runs all of Dhoomdhaam's background work as **AWS Lambda functions** triggered by **Amazon SQS** queues and **Amazon EventBridge Scheduler**: it frees unpaid seats when a hold expires, sends tickets, refunds late payments and runs the scheduled audits. There are no servers, no workflow engine and no long-running workers: every job reads what it needs from the database, so any run can fail and the next one finishes the work. Private, with no public address. Part of the [Dhoomdhaam architecture](../../README.md).

| | |
|---|---|
| **Runs as** | Node.js + TypeScript Lambda functions (arm64), one set per cell, in the cell's private subnets over 3 AZs, in the cell's home region and its failover region |
| **Triggered by** | SQS queues (hold timers, tickets, refunds) and EventBridge Scheduler (sweeper, outbox relay, audit, nightly jobs) |
| **Talks to** | The cell's Aurora writer through RDS Proxy, the primary of the cell's Redis (holds, seat state, pools, and the seat stream that carries "freed" and "extended"), and the internal APIs of [payment-service](payment-service.md) (payment checks, cancellations, refunds, reconciliation) and notification-service (e-mail, SMS, app push) |
| **Fed by** | Timer messages from the [api-gateway](api-gateway.md), one per hold; outbox entries and job messages from payment-service |
| **Publishes** | "Freed" and "extended" seat changes, appended to the event's seat stream by the free and extend scripts, relayed through Amazon MSK and pushed to fans by the [websocket-service](websocket-service.md) |

---

## 1. Responsibilities

| Area | What the worker-service does |
|---|---|
| **Hold expiry** | Clears a hold that was not paid within seconds of its expiry: in Redis only if it never reached Pay, in the database too if it did; extends a hold whose payment is still processing (§3) |
| **Sweeper** | Every minute, clears any expired hold the timer missed, in the cell's Redis and its database (§4) |
| **Outbox relay** | Every minute, sends any job whose message was not sent after its commit (§2) |
| **Follow-ups** | Tickets by e-mail and SMS after a sale; automatic refund of a payment that succeeded after its hold was freed (§5) |
| **Scheduled jobs** | The audit, nightly payment reconciliation, nightly archiving (§6) |
| **Operations jobs** | Rebuilding the cell's Redis (sold seats, the holds of bookings, pools) from the database or checking it against the database, and reconciling payments after a cell failover; started by on-call or by the automated regional failover (§6) |

## 2. How jobs reach the worker-service

```mermaid
flowchart LR
  GW["api-gateway"] -->|"after the hold:<br/>timer message, delayed to expiry"| HQ[("SQS<br/>hold timers")]
  PAY["payment-service"] -->|"change + outbox entry<br/>one transaction"| DB[("Aurora writer<br/>outbox, holds, seat history")]
  PAY -->|"after commit"| JQ[("SQS<br/>tickets, refunds")]
  SCH["EventBridge Scheduler"] -->|"every minute"| SW["sweeper"]
  SCH -->|"every minute"| RL["outbox relay"]
  SCH -->|"every minute, nightly"| AU["audit, reconciliation,<br/>archiving"]
  HQ --> HX["hold-expiry function"]
  JQ --> FU["ticket and refund functions"]
  RL -->|"unsent entries"| JQ
  HX --> DB
  SW --> DB
  HX --> BR[("Cell's Redis<br/>holds, expiry index")]
  SW --> BR
  FU -->|"refunds, checks"| PAY
  FU -->|"tickets"| NOT["notification-service"]
  HX -->|"payment checks, cancellations"| PAY
```

Every job has a **fast path** and a **safety net**:

| Job | Fast path | Safety net |
|---|---|---|
| **Hold expiry** | The api-gateway sends a timer message right after the hold is taken, delayed until the hold's expiry time | The sweeper, every minute, finds every expired hold in the cell's Redis expiry index and every expired booking still `HELD` |
| **Send tickets, refund** | payment-service writes an outbox entry in the same transaction as the sale or refund need, and sends the job message right after the commit | The outbox relay, every minute, sends every entry not yet marked as sent |

- **Nothing is lost.** Each hold is indexed by its expiry in the cell's Redis, each booking stores its expiry time, and each outbox entry commits with the change that needs it. A crash before the message is sent only delays the job until the next sweep or relay.
- **At least once, safe to repeat.** SQS can deliver a message twice, and the fast path and the safety net can both find the same job. Every job checks its state first and changes it only under a condition (the booking is still `HELD`, the Redis hold still names it, the tickets are not yet sent, the refund uses an idempotency key with the provider), so a second run does nothing.
- **Holds need no outbox entry.** The hold itself, in the Redis expiry index or as a booking with its expiry time, is what the sweeper reads.

### How the code is split

| Where | What lives there |
|---|---|
| `services/worker` | Every Lambda function: hold expiry, sweeper, outbox relay, tickets, refunds, audit, nightly and operations jobs |
| Shared job definitions (`packages/*`) | The job names, their validated message bodies, and one helper that adds an outbox entry inside the caller's transaction and sends the message after the commit |
| Shared seat changes (`packages/*`) | The Redis hold script, and claim, extend, sell and release in the database, with their conditions, plus the seat-history record. Used by the api-gateway (hold), payment-service (claim at checkout, sell, and release after the third failed payment) and the worker-service (extend and release), so the rules for a seat exist in one place |
| payment-service and notification-service | Anything that needs a provider key or a message template. The worker-service calls their internal APIs; it holds no provider keys itself |

---

## 3. Hold expiry: freeing seats that were not paid

Every hold has an **expiry time**, 10 minutes after Reserve: in the cell's Redis from Reserve, and on its booking in the database once the fan pays. Three rules make expiry correct even if no job ever runs:
- **A hold not yet paid for expires by itself.** Its expiry is stored with it, and every Redis script and every read (each region's seat cache included) treats a hold past its expiry as free, so Reserve can take the seats at once and GA tickets count as free before they are returned. Redis announces nothing when a hold expires, so the release is always written to the seat stream by the timer or the sweeper ([Redis design §6](../redis/REDIS-DESIGN.md#6-expiry-and-release)).
- **Expired means free in the database.** A booking whose expiry has passed with no payment in progress counts as free to the claim at Pay, to the counts and to the Redis rebuild, before any job has run.
- **Screens keep time themselves.** The "held" message carries the expiry time and the time remaining, so every screen greys the seat back in at that second.

**A hold with a payment in progress never counts as expired.** If the payment is still processing when the hold's time runs out, the hold is extended by **5 minutes**, at most **twice**: a hold lasts at most 20 minutes.

```mermaid
flowchart TB
  M["Timer message arrives<br/>(delayed to the hold's expiry)"] --> BK{"A booking with the<br/>hold's id in the writer?"}
  BK -->|"no, and not checking out:<br/>never reached Pay"| RC["Remove what is left of the hold<br/>from Redis, return GA tickets"]
  RC --> PB
  BK -->|"no, but checking out"| AG["Send the timer again<br/>a few seconds later"]
  BK -->|"yes"| RD{"Read the booking"}
  RD -->|"SOLD or already released"| D["Done"]
  RD -->|"expiry is later than now"| RQ["Send the timer again,<br/>delayed to the new expiry"]
  RD -->|"payment PROCESSING"| CK["Ask payment-service to check<br/>the payment with the provider"]
  CK -->|"succeeded: seats SOLD"| D
  CK -->|"failed"| FR
  CK -->|"still processing,<br/>fewer than 2 extensions"| EX["One transaction: expiry +5 min,<br/>seat-history row → extend the Redis hold<br/>and append extended, timer +5 min"]
  CK -->|"still processing<br/>after 2 extensions"| CN["Ask payment-service to cancel<br/>the payment at the provider"]
  CN --> FR
  RD -->|"expired, no payment in progress"| FR["One transaction: seats AVAILABLE,<br/>booking EXPIRED, seat-history row"]
  FR --> RL["Remove the Redis hold if it still names<br/>the booking, return GA tickets to the pool"]
  RL --> PB["Append freed to the seat stream,<br/>tell the fan their hold expired"]
  PB --> D
```

| Step | How it works |
|---|---|
| **Timer** | The api-gateway sends the message right after the hold is taken, with an SQS delay up to the hold's expiry (10 minutes; SQS allows up to 15). The function picks it up within a second or two of the expiry time |
| **Look up** | The function looks for a booking with the hold's id in the Aurora writer. Nobody signals the timer: the database, and Redis for a hold that never reached Pay, are the only records it trusts |
| **Never reached Pay** | No booking: the hold's seats have already expired in Redis. The function runs the free script, which removes what is left of the hold (its record, and its GA tickets, returned to the pool) and appends "freed" to the seat stream, and tells the fan. No database row is written. A hold marked as checking out has a checkout under way, so the timer is sent again a few seconds later instead |
| **Payment in progress** | It asks payment-service to check the payment with the provider; payment-service applies the result itself (a success sells the seats, a failure marks the payment `FAILED`) |
| **Extend** | Still processing, fewer than 2 extensions: one transaction moves the booking's expiry 5 minutes later and writes a seat-history row; then the extend script moves the Redis hold and appends "extended" with the new expiry so screens move their timers, and the timer is sent again with a 5-minute delay |
| **Cancel** | Still processing after 2 extensions: payment-service cancels the payment at the provider and marks it `FAILED`, then the booking is released. If the provider confirms it later anyway, the late-success refund (§5) applies |
| **Release in the database first** | One transaction, using the shared seat module, frees the seats only if the booking is still `HELD`, has expired and has no payment in progress, marks it `EXPIRED` and writes a seat-history row. The row lock it takes serializes it with any webhook or new payment for the same booking |
| **Then Redis and screens** | Run the free script, which removes the Redis hold only if it still names this booking, returns GA tickets to their pool and appends "freed" to the seat stream; then tell the fan their hold expired (on their personal channel in the [websocket-service](websocket-service.md) if the app is open, otherwise by app push or e-mail through notification-service) |

```
10:00  Alice reserves A12 → hold h1 in Redis, expires 10:10   timer: +10 min
10:08  Alice pays → checkout: booking h1 HELD, payment PROCESSING (3-D Secure)
10:10  timer: provider says processing           → expiry 10:15, "extended", timer +5 min
10:15  timer: provider says succeeded            → SOLD, "sold", tickets sent
       worst case: 10:20 second extension, 10:25 cancel and release
```

**Races it is safe against:**

| Race | Result |
|---|---|
| The webhook confirming a payment arrives as the function frees the seats | Both take the booking's row lock. If the sale commits first, the function finds the seats `SOLD` and stops. If the release commits first, the sale changes no rows and payment-service marks the payment `REQUIRES_REFUND` |
| The fan presses "Pay" a moment before expiry | Pay marks the hold as checking out in one atomic Redis step, only while it is still valid, and the timer never removes a hold so marked. Either the checkout goes ahead and the booking decides from then on, or the hold has expired and Pay answers "hold expired". Once there is a booking, starting a payment and freeing it take the same row lock |
| A new fan holds the seat before any job runs | Redis lets a new hold take a seat whose hold has expired; the timer then removes only what still names the old hold. If the old hold had reached Pay, the new fan's claim at Pay treats the expired booking as free, marks it `EXPIRED` in its own transaction, and the timer and the sweeper find nothing to do |
| The third failed payment frees the seats first | payment-service releases the booking in the same transaction as the failure; the timer finds it released and stops |
| The timer is delivered twice, or the sweeper gets there first | Every step is conditional: the second run finds the hold already removed, or its booking released or extended, and does nothing |

### Seat history

From checkout on, every change to a booking adds one row to the append-only **seat history** table, in the same transaction as the change: held (at Pay), extended, sold, expired, released after the third failed payment, and why. Bookings are never deleted; they keep their final status. A hold that never reached Pay leaves no row; holds and their expiries are counted in the metrics instead. Reports read seat history from an Aurora reader, and history older than its event is archived to S3 with the bookings.

---

## 4. Sweeper: the safety net for expiry

EventBridge Scheduler runs the sweeper **every minute in each cell**. It finds holds in the cell's Redis expiry index whose time has passed, and bookings still `HELD` whose expiry has passed, in batches, skipping rows another transaction is changing (they are picked up next time), and runs the same decision as the timer for each: clear, release, extend, check or cancel.

- **No state to lose.** Each run starts from "everything already due", so a failed or skipped run is caught up by the next.
- **Normally idle.** The timer frees holds within seconds; the sweeper only finds holds whose timer message was never sent or was lost, for example in a region failover.
- **Watched.** Each run reports a heartbeat. On-call is paged if runs stop, or if an expired hold is left unreleased for more than a few minutes. A rising share of holds freed by the sweeper rather than the timer means timer messages are being lost.

---

## 5. Follow-ups

| Job | Queue | Steps | On failure |
|---|---|---|---|
| **Send tickets** | tickets | Read the booking; skip it if the tickets were already sent; ask notification-service to send the e-mail and, if the fan opted in, the SMS; mark them sent | Retried with backoff for up to a day, then the dead-letter queue; the tickets are always in "my bookings" anyway |
| **Refund** | refunds | Ask payment-service to refund the payment (with a refund idempotency key, so a repeat never refunds twice); payment-service marks it `REFUNDED`; then send the refund e-mail | Retried until the provider confirms; after an hour, the message moves to the dead-letter queue and on-call is paged |

## 6. Scheduled and operations jobs

| Job | When (EventBridge Scheduler) | What it does |
|---|---|---|
| **Sweeper** | Every minute, per cell | §4 |
| **Outbox relay** | Every minute, per cell | Sends every outbox entry not yet marked as sent, then marks it sent |
| **Audit** | Every minute, per cell | Checks that available + held + sold add up per tier, that Redis's sold seats, the holds of bookings and the pools match the database, and that no payment is stuck `INITIATED`. Redis is repaired from the database, and stuck payments are sent to payment-service to check; a mismatch inside the database pauses that event's sales and pages on-call |
| **Payment reconciliation** | Nightly | Asks payment-service to match every payment of the day against the provider's records; any difference is fixed through the outbox and reported |
| **Archiving** | Nightly | Moves bookings, payments and seat history of past events to Amazon S3, and deletes sent outbox entries after 7 days |
| **Redis rebuild** | On demand, after a cell's Redis is replaced in its region | Rebuilds seat state, sold seats, the holds of bookings still `HELD` and GA pools from the database before Redis is used for holds again. Holds that never reached Pay can't be rebuilt; their fans are told to pick again when they next act |
| **Redis check** | In every cell failover, and after moving back | Checks the promoted Redis, which came over with its holds, against the promoted database: every booking still `HELD` and every sold seat is rewritten from the database, and anything that disagrees is corrected through the same scripts |
| **Failover reconciliation** | Started by the automated regional failover | Matches every payment the provider confirmed since the start of the loss window against the promoted database before the cell reopens (see [README §8.4](../../README.md#84-backups-and-disaster-recovery)) |

---

## 7. Regions and durability

- **Jobs run where the cell is active.** Each cell's queues, schedules and functions exist in its home region and in its failover region, the nearest other region running Dhoomdhaam. A function acts only while its region holds the cell's write lease; in the other region it starts, sees no lease and stops.
- **Cell failover.** Timer and job messages queued in the old region are not needed. The cell's Redis comes over with Global Datastore, holds included, except those taken in the last second. Once the failover region holds the lease, its sweeper frees every expired booking and its outbox relay sends every unsent job, both from the promoted database, and the Redis check and failover reconciliation run before the cell reopens. When the cell moves back to its home region, the functions there take over the same way.
- **Deployments.** Each function is released as a new version behind an alias, shifted gradually with automatic rollback. A message is self-contained and re-reads the database, so a message sent by the old version is handled correctly by the new one.

## 8. When something fails

| Failure | What happens |
|---|---|
| A function run fails | SQS makes the message visible again and it is retried with backoff; after its limit it moves to the queue's dead-letter queue and on-call is paged |
| A timer message is never sent, or is lost | The sweeper clears the hold within a minute. A hold not yet paid for had already expired in Redis, so its seats were back on sale at the expiry time |
| A job message is never sent | The outbox relay sends it within a minute |
| A scheduled run is missed | The next run catches up, because every scheduled job works on "everything due" |
| payment-service is unavailable during a payment check | The message is retried. The hold stays held while its payment's result is unknown, so a fan who has paid never loses the seat |
| Redis is unavailable during a release | The database is already freed; the Redis step is retried, and Reserve waits for Redis to be rebuilt in any case |
| Aurora writer failover | Runs fail and are retried by SQS or by the next scheduled run |

## 9. Scaling

- **Separate queues:** hold timers, tickets and refunds each have their own queue, dead-letter queue and function, so a burst of ticket e-mails after a sell-out can never delay freeing seats.
- **Scaled on queue depth:** Lambda adds concurrent runs as a queue fills, and scales to zero when it is empty.
- **The writer is protected:** each queue's trigger has a maximum concurrency, and every function connects through the cell's RDS Proxy, so a burst of expiries after a hot on-sale can't flood the writer with connections.
- **Light on the database:** a timer for a hold that never reached Pay costs one indexed read and a Redis call; one for a booking costs a read and, if unpaid, one small transaction; the sweeper and relay read through indexes on due bookings and unsent entries.
- **Cost:** about $3–4 a month in SQS and Lambda charges per million holds; EventBridge Scheduler runs cost cents.

## 10. Observability

- Age of the oldest message and depth per queue; messages in each dead-letter queue.
- Time from a hold's expiry to its release; holds freed by the timer versus the sweeper.
- Extensions, payment checks and cancellations at expiry, and their results.
- Sweeper, relay and audit heartbeats; schedule runs missed or late.
- Ticket sends and refunds: succeeded, retrying, failed.
- Traces from the change that queued the job into each function run, through OpenTelemetry for Lambda.
