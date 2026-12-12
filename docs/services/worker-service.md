# worker-service

> Runs all of Dhoomdhaam's background work: it frees unpaid seats when a hold expires, sends tickets, refunds late payments and runs the scheduled audits. It is the only service with Temporal code. Other services never start a background job directly: they write an outbox entry in the same transaction as their change, and the worker-service runs it. Private, with no public address. Part of the [Dhoomdhaam architecture](../../README.md).

| | |
|---|---|
| **Runs as** | Node.js + TypeScript with the Temporal TypeScript SDK; ≥ 3 pods over 3 AZs on Amazon EKS, in every region, in separate pod groups per task queue |
| **Reached through** | Nothing: it has no API. It reads the outbox and receives work from Temporal |
| **Talks to** | The Aurora writer (outbox, seat release, audits), Redis (seat locks, pools, "freed" messages), Temporal, and the internal APIs of [payment-service](payment-service.md) (payment checks, refunds, reconciliation) and notification-service (e-mail and SMS) |
| **Fed by** | Outbox entries written by the [api-gateway](api-gateway.md) and payment-service; schedules for its own recurring jobs |
| **Publishes** | "Freed" seat changes on Redis pub/sub, pushed to fans by the [websocket-service](websocket-service.md) |

---

## 1. Responsibilities

| Area | What the worker-service does |
|---|---|
| **Outbox relay** | Reads new outbox entries from the home cluster and starts one Temporal workflow per entry, exactly once |
| **Hold expiry** | Waits until each hold expires and frees its seats if they were never paid: the cleanup of seats not paid within 10 minutes |
| **Follow-ups** | Tickets e-mail and SMS after a sale; automatic refund of a payment that succeeded after its hold was freed |
| **Scheduled jobs** | The every-minute audit, nightly payment reconciliation, nightly archiving and outbox cleanup |
| **Operations jobs** | Rebuilding Redis locks and pools from the database, and reconciling payments after a region failover; started by on-call or by the failover runbook |

## 2. How background jobs are requested

**One rule: a service that needs background work writes an outbox entry in the same database transaction as the change that needs it.** No other service imports the Temporal SDK, starts a workflow or holds workflow code.

```mermaid
flowchart LR
  GW["api-gateway"] -->|"hold + hold-expiry job<br/>one transaction"| OB[("Aurora writer<br/>outbox table")]
  PAY["payment-service"] -->|"payment change + follow-up job<br/>one transaction"| OB
  OB -->|"new entries, in order"| RL["worker-service<br/>outbox relay"]
  RL -->|"start workflow<br/>id taken from the entry"| T["Temporal"]
  T -->|"task queues"| WK["worker-service<br/>workflows and steps"]
  WK -->|"free seats, audits"| OB
  WK -->|"payment checks, refunds"| PAY
  WK -->|"tickets e-mail, SMS"| NOT["notification-service<br/>Amazon SES, SNS"]
```

| Job | Written by | In the same transaction as | What the worker-service does |
|---|---|---|---|
| **Hold expiry** | api-gateway | Reserve: the hold is created | Waits until the hold expires, then frees its seats if they were not sold (§3) |
| **Send tickets** | payment-service | The payment is `SUCCEEDED` and the seats `SOLD` | Asks notification-service to send the tickets by e-mail (Amazon SES) and SMS (Amazon SNS) |
| **Refund** | payment-service | The payment is marked `REQUIRES_REFUND` | Asks payment-service to refund it with the provider, retried until done, then sends the refund e-mail |

- **Nothing is lost or sent too early.** The job and the change commit together or not at all, so a crash can never leave a hold without its expiry job, or send tickets for a sale that rolled back.
- **Exactly once.** The relay reads committed entries in order a few times a second, sharing the work between pods with `SKIP LOCKED`, and starts each workflow with an id taken from the entry (the hold id for a hold expiry). Temporal refuses a second workflow with the same id, so an entry relayed twice still runs once. The entry is then marked as relayed.
- **Short delay.** A job starts within about a second of its commit. Nothing depends on that being faster: the hold-expiry job sleeps until the expiry time stored with the hold.

### How the code is split

| Where | What lives there |
|---|---|
| `services/worker` | Every workflow, every step, every schedule and the outbox relay. The only package allowed to depend on the Temporal SDK; a build rule fails any other package that imports it |
| Shared job definitions (`packages/*`) | The job names, their validated inputs, and one helper that adds an outbox entry inside the caller's transaction. This is all the api-gateway and payment-service know about background work |
| Shared seat changes (`packages/*`) | Claim, sell and release, with their conditions. Used by the api-gateway (claim), payment-service (sell, and release after the third failed payment) and the worker-service (release at expiry), so the rules for a seat exist in one place |
| payment-service and notification-service | Anything that needs a provider key or a message template. The worker-service calls their internal APIs from workflow steps; it holds no provider keys itself |

---

## 3. Hold expiry: freeing seats that were not paid

Every hold has an expiry time in the database: 10 minutes after Reserve, moved 3 minutes later by payment-service when a payment starts processing. The hold-expiry workflow starts from the outbox entry written with the hold, sleeps until that time, and then decides.

```mermaid
flowchart TB
  S["Hold-expiry job starts<br/>from the outbox"] --> SL["Sleep until the hold's expiry time"]
  SL --> RD{"Read the hold<br/>from the Aurora writer"}
  RD -->|"seats SOLD, or hold already released"| D["Done"]
  RD -->|"expiry moved later<br/>(a payment started processing)"| SL
  RD -->|"a payment is still PROCESSING<br/>at the end of its grace period"| CK["Ask payment-service<br/>to check with the provider"]
  CK -->|"paid: seats SOLD"| D
  CK -->|"not paid: payment FAILED"| FR
  RD -->|"expired, no payment in progress"| FR["One transaction: free the seats<br/>only if the hold is still HELD,<br/>expired and has no payment in progress"]
  FR --> RL["Delete the Redis locks only if they<br/>still name this hold; GA tickets<br/>return to the pool"]
  RL --> PB["Publish freed"]
  PB --> D
```

| Step | How it works |
|---|---|
| **Sleep** | A durable Temporal timer until the hold's expiry time. A sleeping job costs nothing and survives crashes and deployments |
| **Re-read** | On waking, the job reads the hold from the Aurora writer. Payment-service never signals the job: the database is the only record it trusts |
| **Grace period** | If payment-service moved the expiry later because a payment started processing, the job sleeps again until the new time |
| **Payment still processing** | At the end of the grace period, the job asks payment-service to check the payment with the provider. Payment-service applies the result itself: a success sells the seats, anything else marks the payment `FAILED` |
| **Free in the database first** | One transaction, using the shared seat module, frees the seats only if the hold is still `HELD`, has expired and has no payment in progress, and marks the hold expired. The row lock it takes serializes it with any webhook or new payment for the same hold |
| **Then Redis** | The job deletes each seat lock only if it still names this hold, returns GA tickets to their pool, and publishes "freed" on the event's channel. Redis never offers a seat that the database still holds |

**Freeing is cleanup, not a gate.** Reserve already treats a hold past its expiry time as free, and every Redis hold lock expires on its own at the same moment. If the worker-service is late or down, seats still return to sale on time; only the "freed" message and the per-tier counts on screens lag until the job runs or the websocket-service's regular re-read catches up.

**Races it is safe against:**

| Race | Result |
|---|---|
| The webhook confirming a payment arrives as the job frees the seats | Both take the hold's row lock. If the sale commits first, the job finds the seats `SOLD` and stops. If the release commits first, the sale changes no rows and payment-service marks the payment `REQUIRES_REFUND`, which writes a refund job |
| The fan presses "Pay" a moment before expiry | Starting the payment and freeing the hold take the same row lock. Either the payment starts and moves the expiry later, so the job sleeps again, or the hold is released first and Pay answers "hold expired" |
| The third failed payment frees the seats first | Payment-service releases the hold in the same transaction as the failure; the job wakes, finds it released, and stops |
| The job runs twice | The workflow id is the hold id, so it cannot. Every step is also safe to repeat: the database release and the Redis deletes are conditional |

---

## 4. Follow-ups

| Job | Steps | On failure |
|---|---|---|
| **Send tickets** | Read the booking; ask notification-service to send the e-mail and, if the fan opted in, the SMS | Retried with backoff for up to a day; the tickets are always in "my bookings" anyway |
| **Refund** | Ask payment-service to refund the payment (payment-service uses a refund idempotency key with the provider, so a repeat never refunds twice); payment-service marks it `REFUNDED`; then send the refund e-mail | Retried until the provider confirms; after an hour of failures, on-call is paged |

## 5. Scheduled and operations jobs

| Job | When | What it does |
|---|---|---|
| **Audit** | Every minute, per home cluster | Checks that available + held + sold add up per tier, that Redis locks and pools match the database's holds, that no expired hold is left unreleased, and that no payment is stuck `INITIATED` or past its grace period. Redis is repaired from the database, and stuck payments are sent to payment-service to check; a database mismatch pauses that event's sales and pages on-call |
| **Payment reconciliation** | Nightly | Asks payment-service to match every payment of the day against the provider's records; any difference is fixed through the outbox and reported |
| **Archiving** | Nightly | Moves bookings and payments of past events to Amazon S3, and deletes relayed outbox entries after 7 days |
| **Redis rebuild** | On demand, and after a Redis cluster is replaced | Rebuilds seat locks and GA pools from the database before Redis is used for holds again |
| **Failover reconciliation** | Started by the region-failover runbook | Matches every payment the provider confirmed against the promoted database before the moved events reopen (see [README §8.4](../../README.md#84-backups-and-disaster-recovery)) |

Recurring jobs are Temporal schedules: there are no cron jobs, and a missed run is caught up instead of skipped or doubled.

---

## 6. Regions and durability

- **Jobs run where the event lives.** Each region's worker-service relays the outboxes of the home clusters its region writes for, and runs their jobs. Workflows and their timers are stored by Temporal, whose history is replicated to the standby region.
- **Region failover.** When a home cluster moves to its standby region, that region's worker-service takes over its outbox and its running jobs, which resume from the replicated history. Jobs whose outbox entries were not yet relayed are still in the promoted database.
- **Deployments.** Workflow code is versioned, so jobs that are already running (a hold sleeping for its remaining minutes) finish with the logic they started with.

## 7. When something fails

| Failure | What happens |
|---|---|
| A worker pod crashes | Temporal gives its steps to another pod; workflows resume where they stopped |
| The relay stops | Entries wait in the outbox and are relayed in order when it returns. Seats still return to sale on time (§3); e-mails are late |
| Temporal is unavailable | The relay keeps entries in the outbox and retries; nothing is lost |
| payment-service is unavailable during a payment check | The step is retried with backoff. The hold stays held while its payment's result is unknown, so a fan who has paid never loses the seat |
| Redis is unavailable during a release | The database is already freed; the Redis step is retried, and the lock expires on its own in any case |
| A job keeps failing | It is retried with backoff, and on-call is paged once it crosses its limit; nothing is skipped silently |

## 8. Scaling

- **Separate task queues and pod groups:** hold expiry; follow-ups (tickets and refunds); scheduled and operations jobs. A burst of ticket e-mails after a sell-out can never delay freeing seats.
- **Scaled on backlog:** each pod group scales out on its task queue's backlog, and is raised before every scheduled on-sale.
- **Light on the database:** a hold-expiry job costs one read and, if unpaid, one small transaction; the relay's poll uses an index on unrelayed entries.

## 9. Observability

- Outbox entries waiting and the age of the oldest one; relay throughput.
- Holds freed by expiry, and how long after expiry each was freed.
- Payment checks at the end of the grace period, and their results.
- Ticket sends and refunds: succeeded, retrying, failed.
- Audit findings per run; schedule runs missed or late.
- Traces from the change that wrote the entry, through the relay, into each workflow step.
