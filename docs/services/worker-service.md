# worker-service

> Runs all of Dhoomdhaam's background work as **AWS Lambda functions** triggered by **Amazon SQS** queues and **Amazon EventBridge Scheduler**: it frees unpaid seats when a hold expires, sends tickets, refunds late payments and runs the scheduled audits. There are no servers, no workflow engine and no long-running workers: every job reads what it needs from the database, so any run can fail and the next one finishes the work. Private, with no public address. Part of the [Dhoomdhaam architecture](../../README.md).

| | |
|---|---|
| **Runs as** | Node.js + TypeScript Lambda functions (arm64), one set per cell, in the cell's private subnets over 3 AZs, in the cell's active region and its standby region |
| **Triggered by** | SQS queues (hold timers, tickets, refunds) and EventBridge Scheduler (sweeper, outbox relay, audit, nightly jobs) |
| **Talks to** | The cell's Aurora writer through RDS Proxy, the cell's Redis (locks, pools, "freed" and "extended" messages), and the internal APIs of [payment-service](payment-service.md) (payment checks, cancellations, refunds, reconciliation) and notification-service (e-mail, SMS, app push) |
| **Fed by** | Timer messages from the [api-gateway](api-gateway.md); outbox entries and job messages from payment-service |
| **Publishes** | "Freed" and "extended" seat changes on Redis pub/sub, pushed to fans by the [websocket-service](websocket-service.md) |

---

## 1. Responsibilities

| Area | What the worker-service does |
|---|---|
| **Hold expiry** | Frees the seats of a hold that was not paid, within seconds of its expiry, and extends a hold whose payment is still processing (§3) |
| **Sweeper** | Every minute, frees any expired hold the timer missed (§4) |
| **Outbox relay** | Every minute, sends any job whose message was not sent after its commit (§2) |
| **Follow-ups** | Tickets by e-mail and SMS after a sale; automatic refund of a payment that succeeded after its hold was freed (§5) |
| **Scheduled jobs** | The audit, nightly payment reconciliation, nightly archiving (§6) |
| **Operations jobs** | Rebuilding Redis locks and pools from the database, and reconciling payments after a cell failover; started by on-call or by the failover runbook (§6) |

## 2. How jobs reach the worker-service

```mermaid
flowchart LR
  GW["api-gateway"] -->|"after the hold commits:<br/>timer message, delayed to expiry"| HQ[("SQS<br/>hold timers")]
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
  FU -->|"refunds, checks"| PAY
  FU -->|"tickets"| NOT["notification-service"]
  HX -->|"payment checks, cancellations"| PAY
```

Every job has a **fast path** and a **safety net**:

| Job | Fast path | Safety net |
|---|---|---|
| **Hold expiry** | The api-gateway sends a timer message right after the hold commits, delayed until the hold's expiry time | The sweeper, every minute, finds every expired hold still marked `HELD` |
| **Send tickets, refund** | payment-service writes an outbox entry in the same transaction as the sale or refund need, and sends the job message right after the commit | The outbox relay, every minute, sends every entry not yet marked as sent |

- **Nothing is lost.** The hold, with its expiry time, and each outbox entry commit with the change that needs them. A crash between the commit and the message only delays the job until the next sweep or relay.
- **At least once, safe to repeat.** SQS can deliver a message twice, and the fast path and the safety net can both find the same job. Every job checks the database first and changes it only under a condition (the hold is still `HELD`, the tickets are not yet sent, the refund uses an idempotency key with the provider), so a second run does nothing.
- **Holds need no outbox entry.** The hold row itself, with its expiry time, is what the sweeper reads.

### How the code is split

| Where | What lives there |
|---|---|
| `services/worker` | Every Lambda function: hold expiry, sweeper, outbox relay, tickets, refunds, audit, nightly and operations jobs |
| Shared job definitions (`packages/*`) | The job names, their validated message bodies, and one helper that adds an outbox entry inside the caller's transaction and sends the message after the commit |
| Shared seat changes (`packages/*`) | Claim, extend, sell and release, with their conditions, plus the seat-history record. Used by the api-gateway (claim), payment-service (sell, and release after the third failed payment) and the worker-service (extend and release), so the rules for a seat exist in one place |
| payment-service and notification-service | Anything that needs a provider key or a message template. The worker-service calls their internal APIs; it holds no provider keys itself |

---

## 3. Hold expiry: freeing seats that were not paid

Every hold has an **expiry time** in the database, 10 minutes after Reserve. Three rules make expiry correct even if no job ever runs:
- **Expired means free.** Reserve claims a seat that is `AVAILABLE` or whose hold has expired with no payment in progress; seat maps and per-tier counts apply the same rule.
- **Locks expire by themselves.** Each Redis hold lock expires at the hold's expiry time. GA pools record each hold's expiry, so tickets of an expired hold count as free before they are returned.
- **Screens keep time themselves.** The "held" message carries the expiry time and the time remaining, so every screen greys the seat back in at that second.

**A hold with a payment in progress never counts as expired.** If the payment is still processing when the hold's time runs out, the hold is extended by **5 minutes**, at most **twice**: a hold lasts at most 20 minutes.

```mermaid
flowchart TB
  M["Timer message arrives<br/>(delayed to the hold's expiry)"] --> RD{"Read the hold<br/>from the Aurora writer"}
  RD -->|"SOLD or already released"| D["Done"]
  RD -->|"expiry is later than now"| RQ["Send the timer again,<br/>delayed to the new expiry"]
  RD -->|"payment PROCESSING"| CK["Ask payment-service to check<br/>the payment with the provider"]
  CK -->|"succeeded: seats SOLD"| D
  CK -->|"failed"| FR
  CK -->|"still processing,<br/>fewer than 2 extensions"| EX["One transaction: expiry +5 min,<br/>seat-history row → extend Redis lock,<br/>publish extended, timer +5 min"]
  CK -->|"still processing<br/>after 2 extensions"| CN["Ask payment-service to cancel<br/>the payment at the provider"]
  CN --> FR
  RD -->|"expired, no payment in progress"| FR["One transaction: seats AVAILABLE,<br/>hold EXPIRED, seat-history row"]
  FR --> RL["Delete Redis locks still naming the hold,<br/>return GA tickets to the pool"]
  RL --> PB["Publish freed; tell the fan<br/>their hold expired"]
  PB --> D
```

| Step | How it works |
|---|---|
| **Timer** | The api-gateway sends the message right after the hold commits, with an SQS delay up to the hold's expiry (10 minutes; SQS allows up to 15). The function picks it up within a second or two of the expiry time |
| **Re-read** | The function reads the hold from the Aurora writer. Nobody signals the timer: the database is the only record it trusts |
| **Payment in progress** | It asks payment-service to check the payment with the provider; payment-service applies the result itself (a success sells the seats, a failure marks the payment `FAILED`) |
| **Extend** | Still processing, fewer than 2 extensions: one transaction moves the expiry 5 minutes later and writes a seat-history row; then the Redis lock is extended, "extended" is published with the new expiry so screens move their timers, and the timer is sent again with a 5-minute delay |
| **Cancel** | Still processing after 2 extensions: payment-service cancels the payment at the provider and marks it `FAILED`, then the hold is released. If the provider confirms it later anyway, the late-success refund (§5) applies |
| **Release in the database first** | One transaction, using the shared seat module, frees the seats only if the hold is still `HELD`, has expired and has no payment in progress, marks the hold `EXPIRED` and writes a seat-history row. The row lock it takes serializes it with any webhook or new payment for the same hold |
| **Then Redis and screens** | Delete each seat lock only if it still names this hold, return GA tickets to their pool, publish "freed", and tell the fan their hold expired (on their personal channel in the [websocket-service](websocket-service.md) if the app is open, otherwise by app push or e-mail through notification-service) |

```
10:00  Alice reserves A12 → hold h1, expires 10:10   timer: +10 min
10:08  Alice starts paying (3-D Secure)          → payment PROCESSING
10:10  timer: provider says processing           → expiry 10:15, "extended", timer +5 min
10:15  timer: provider says succeeded            → SOLD, "sold", tickets sent
       worst case: 10:20 second extension, 10:25 cancel and release
```

**Races it is safe against:**

| Race | Result |
|---|---|
| The webhook confirming a payment arrives as the function frees the seats | Both take the hold's row lock. If the sale commits first, the function finds the seats `SOLD` and stops. If the release commits first, the sale changes no rows and payment-service marks the payment `REQUIRES_REFUND` |
| The fan presses "Pay" a moment before expiry | Starting the payment and freeing the hold take the same row lock. Either the payment starts, so the hold no longer counts as expired, or the hold is released first and Pay answers "hold expired" |
| A new fan claims the seat before any job runs | Reserve takes the seat from the expired hold in its own transaction and marks that hold `EXPIRED`; the timer and the sweeper then find nothing to do |
| The third failed payment frees the seats first | payment-service releases the hold in the same transaction as the failure; the timer finds it released and stops |
| The timer is delivered twice, or the sweeper gets there first | Every step is conditional: the second run finds the hold already released or extended and does nothing |

### Seat history

Every change to a hold adds one row to the append-only **seat history** table, in the same transaction as the change: held, extended, sold, expired, released after the third failed payment, and why. Holds are never deleted; they keep their final status. Reports read seat history from an Aurora reader, and history older than its event is archived to S3 with the bookings.

---

## 4. Sweeper: the safety net for expiry

EventBridge Scheduler runs the sweeper **every minute in each cell**. It finds holds still `HELD` whose expiry time has passed, in batches, skipping rows another transaction is changing (they are picked up next time), and runs the same decision as the timer for each: release, extend, check or cancel.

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
| **Audit** | Every minute, per cell | Checks that available + held + sold add up per tier, that Redis locks and pools match the database's holds, and that no payment is stuck `INITIATED`. Redis is repaired from the database, and stuck payments are sent to payment-service to check; a mismatch inside the database pauses that event's sales and pages on-call |
| **Payment reconciliation** | Nightly | Asks payment-service to match every payment of the day against the provider's records; any difference is fixed through the outbox and reported |
| **Archiving** | Nightly | Moves bookings, payments and seat history of past events to Amazon S3, and deletes sent outbox entries after 7 days |
| **Redis rebuild** | On demand, after a Redis cluster is replaced, and in every cell failover | Rebuilds seat locks and GA pools from the database before Redis is used for holds again |
| **Failover reconciliation** | Started by the cell-failover runbook | Matches every payment the provider confirmed since the start of the loss window against the promoted database before the cell reopens (see [README §8.4](../../README.md#84-backups-and-disaster-recovery)) |

---

## 7. Regions and durability

- **Jobs run where the cell is active.** Each cell's queues, schedules and functions exist in its active region and its standby region. A function acts only while its region holds the cell's write lease; in the standby region it starts, sees no lease and stops.
- **Cell failover.** Timer and job messages queued in the old region are not needed. Once the standby region holds the lease, its sweeper frees every expired hold and its outbox relay sends every unsent job, both from the promoted database, and the Redis rebuild and failover reconciliation run before the cell reopens.
- **Deployments.** Each function is released as a new version behind an alias, shifted gradually with automatic rollback. A message is self-contained and re-reads the database, so a message sent by the old version is handled correctly by the new one.

## 8. When something fails

| Failure | What happens |
|---|---|
| A function run fails | SQS makes the message visible again and it is retried with backoff; after its limit it moves to the queue's dead-letter queue and on-call is paged |
| A timer message is never sent, or is lost | The sweeper frees the hold within a minute. Seats were already back on sale at the expiry time |
| A job message is never sent | The outbox relay sends it within a minute |
| A scheduled run is missed | The next run catches up, because every scheduled job works on "everything due" |
| payment-service is unavailable during a payment check | The message is retried. The hold stays held while its payment's result is unknown, so a fan who has paid never loses the seat |
| Redis is unavailable during a release | The database is already freed; the Redis step is retried, and the lock expires and the GA pool counts the hold as expired in any case |
| Aurora writer failover | Runs fail and are retried by SQS or by the next scheduled run |

## 9. Scaling

- **Separate queues:** hold timers, tickets and refunds each have their own queue, dead-letter queue and function, so a burst of ticket e-mails after a sell-out can never delay freeing seats.
- **Scaled on queue depth:** Lambda adds concurrent runs as a queue fills, and scales to zero when it is empty.
- **The writer is protected:** each queue's trigger has a maximum concurrency, and every function connects through the cell's RDS Proxy, so a burst of expiries after a hot on-sale can't flood the writer with connections.
- **Light on the database:** a timer run costs one read and, if unpaid, one small transaction; the sweeper and relay read through indexes on due holds and unsent entries.
- **Cost:** about $3–4 a month in SQS and Lambda charges per million holds; EventBridge Scheduler runs cost cents.

## 10. Observability

- Age of the oldest message and depth per queue; messages in each dead-letter queue.
- Time from a hold's expiry to its release; holds freed by the timer versus the sweeper.
- Extensions, payment checks and cancellations at expiry, and their results.
- Sweeper, relay and audit heartbeats; schedule runs missed or late.
- Ticket sends and refunds: succeeded, retrying, failed.
- Traces from the change that queued the job into each function run, through OpenTelemetry for Lambda.
