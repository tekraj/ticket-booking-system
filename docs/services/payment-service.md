# payment-service

> Owns checkout and every payment. When a fan pays, it writes their hold to the database, claiming its seats; it starts the payment synchronously, confirms it asynchronously from the provider's signed webhook once the sale is stored in two regions, and books or frees the seats. Private: reached only through the [api-gateway](api-gateway.md). Part of the [Dhoomdhaam architecture](../../README.md).

| | |
|---|---|
| **Runs as** | Node.js + TypeScript on Amazon EKS, one deployment per cell: ≥ 3 pods over 3 AZs in the cell's active region, and a small copy in its failover region, ready to scale up |
| **Reached through** | The api-gateway (Pay, status, webhooks) and the [worker-service](worker-service.md) (payment checks, refunds, reconciliation), over internal calls with mTLS; no public address |
| **Talks to** | The payment provider (e.g. Stripe, Adyen, Razorpay, PayPal), the cell's Aurora writer through RDS Proxy (whose 100 ms LSN poller tells it when each sale has reached the failover copy), the primary of the cell's Redis |
| **Owns** | Checkout and payments; with the api-gateway (holds in Redis) and the worker-service, the tickets, holds and bookings of the cell's events |
| **Background work** | Writes follow-up jobs (tickets, refunds) to the outbox in the same transaction as the change, and queues them on SQS right after the commit |
| **Publishes** | "Sold" and "freed" seat changes and payment status, appended to the event's seat stream by its scripts, relayed through Amazon MSK and pushed to fans by the [websocket-service](websocket-service.md) |

---

## 1. Responsibilities

- Run the **payment state machine** for every payment.
- **Check out** each hold when its fan first pays: in one transaction, claim its seats in the database and create its booking.
- **Start** each payment in one quick request: record it, create it with the provider, and answer at once.
- **Confirm** each payment from the provider's signed webhook: verify it, record it once, mark the payment and the seats in one transaction, and tell the fan only once the sale is stored in a second region.
- Count **payment attempts** (3 per hold) and free the seats after the third failure.
- Keep each payment's **status in the cell's Redis**, relayed to every region's seat-cache Redis for the app's polling.
- **Check** a payment with the provider when its webhook is late.
- Write **follow-up jobs** (tickets e-mail and SMS, refunds) to the outbox, and answer the worker-service's payment checks, cancellations, refunds and reconciliation: it is the only service that talks to the provider.

## 2. Payment state machine

```mermaid
stateDiagram-v2
  [*] --> INITIATED: Pay with a new idempotency key, hold valid, seats claimed
  INITIATED --> PROCESSING: created at the provider
  INITIATED --> FAILED: provider refused to create it
  PROCESSING --> SUCCEEDED: signed webhook, seats SOLD in the same transaction
  PROCESSING --> FAILED: declined, abandoned, or cancelled after 2 hold extensions
  PROCESSING --> REQUIRES_REFUND: paid, but the hold was already freed
  REQUIRES_REFUND --> REFUNDED: automatic refund through the outbox
  SUCCEEDED --> [*]
  FAILED --> [*]
  REFUNDED --> [*]
```

Every state change is written to Aurora first and then to the payment's status in the cell's Redis, which the seat-stream relay carries through Amazon MSK to every region's seat-cache Redis, so the app's polling is answered in the fan's own region and never reaches the database. Aurora is the source of truth.

---

## 3. Pay flow: started synchronously, confirmed asynchronously

No request ever waits for the bank. 3-D Secure, UPI or a card network can take 5–30 seconds, and 50,000 open requests would exhaust the gateway's event loop, its timeouts and the database connection pools. So a payment is started in one quick request and confirmed by the provider's webhook, while the app polls for the result.

```mermaid
sequenceDiagram
  autonumber
  participant UI as React app
  participant GW as api-gateway
  participant PAY as payment-service
  participant RD as Cell's Redis primary
  participant SC as Seat-cache Redis (fan's region)
  participant DB as Aurora writer
  participant PSP as Payment provider
  UI->>GW: pay for the hold, idempotency key
  GW->>PAY: token and rate limit checked, forward
  PAY->>RD: hold still valid? mark it as checking out
  PAY->>DB: one transaction: claim the seats, booking HELD, payment INITIATED
  PAY->>PSP: create the payment (outside any transaction)
  PSP-->>PAY: provider reference, client secret
  PAY->>DB: payment PROCESSING
  PAY->>RD: status PROCESSING (relayed through MSK to every seat cache)
  PAY-->>UI: payment id, client secret, PROCESSING (through the gateway)
  UI->>PSP: complete with the provider's SDK (3-D Secure, wallet, UPI)
  loop every 1.5 s, then every 3 s
    UI->>GW: payment status?
    GW->>SC: read status in the fan's region (about 2 ms)
    GW-->>UI: PROCESSING
  end
  PSP->>GW: signed webhook: payment succeeded
  GW->>PAY: through the regional inbox, unchanged
  PAY->>DB: one transaction: payment SUCCEEDED, seats SOLD, booking CONFIRMED, outbox entry
  Note over PAY,DB: wait for the 100 ms LSN poller:<br/>the commit has reached the failover copy (typically 0.1–0.3 s)
  PAY->>RD: sell script: status SUCCEEDED, seats sold, "sold" to the seat stream
  UI->>GW: payment status?
  GW-->>UI: SUCCEEDED, show the tickets
```

### Phase 1: checkout and synchronous start (about 160–320 ms inside the home region)

| Step | How it works |
|---|---|
| **Gateway** | Checks the fan's token and rate limit, then forwards the request, unchanged, to payment-service in the event's cell |
| **Repeat check** | The idempotency key is unique in the database: a repeat (double click, dropped connection) gets the existing payment back, never a second charge. A short Redis lock per hold turns away a second, different Pay while one is starting, and only one payment per hold can be in progress |
| **Hold check** | The hold is read from the cell's Redis: it must belong to this fan, still be valid, and have fewer than 3 failed payments. One atomic step marks it as checking out, only while it is still valid, so it can no longer expire by itself or be cleared by the hold timer. A hold Redis no longer has (lost in a failover) is answered "hold expired", and the fan picks again; nothing has been charged |
| **Checkout** | On the first attempt, one transaction in the cell's writer claims the hold's seats only if they are still free, creates the booking `HELD` with the hold's id, expiry and prices, records it in seat history, and records the payment `INITIATED`. If a seat was taken meanwhile (possible only if Redis lost the hold), nothing is written and the fan is told which seats to pick again. A later attempt finds the booking and records only its new payment |
| **Call** | Payment-service creates the payment with the provider (about 100 ms), outside any database transaction, passing the payment id as the provider's idempotency key so a retried call returns the same provider payment. The payment's metadata names its booking, its tickets and its cell |
| **Processing** | The payment becomes `PROCESSING` with the provider's reference, and from then on the hold never counts as expired. If the payment is still processing when the hold's time runs out, the worker-service extends the hold by **5 minutes**, at most twice, so a slow bank check never loses the seat mid-payment |
| **Answer** | The app gets the payment id, the provider's client secret and the status `PROCESSING` at once; no connection stays open |

### Phase 2: asynchronous confirmation

| Step | How it works |
|---|---|
| **Complete** | The app finishes the payment with the provider's SDK and the client secret: card fields, 3-D Secure, wallets or UPI. Card data goes straight to the provider |
| **Poll** | The app shows "Confirming your payment…" and asks for the status every 1.5 seconds, then every 3 seconds after the first 10, for up to 30 seconds. Each poll is answered by the gateway in the fan's own region, from its seat-cache Redis, in about 2 ms |
| **Webhook** | The provider calls the gateway's webhook route in whichever region is nearest; the gateway checks its signature, stores it in that region's inbox and answers at once; a relay forwards it unchanged to payment-service in the cell named in the payment's metadata |
| **Verify** | Payment-service checks the provider's signature (HMAC) on the exact bytes received, rejects old timestamps, and ignores any provider event it has already recorded. It acts only on a payment it knows, with a matching amount and currency |
| **Commit** | One transaction marks the payment `SUCCEEDED` and the held seats `SOLD`, confirms the booking, and adds an outbox entry for the tickets e-mail and SMS |
| **Second region** | Before the fan is told, payment-service waits until the sale is in the cell's failover copy (Aurora Global Database, typically 0.1–0.3 s), so every confirmed sale exists in two regions. It never queries the copy: a background poller on the writer reads `aurora_global_db_status` every 100 ms and releases each pending confirmation once its commit has reached the failover region. If that replication stalls (the failover region is impaired, or the cell already runs there after a failover), the sale's change event acknowledged by MSK in another region counts instead. Then one Redis script writes the new status, marks the seats sold for good and appends "sold" to the event's seat stream |
| **Show** | The next poll returns `SUCCEEDED` and the app shows the tickets. If the webhook arrived before the fan was back from 3-D Secure, the first poll already shows them |
| **Late webhook** | If the app has polled for 15 seconds and the payment is still `PROCESSING`, the gateway asks payment-service once to check: payment-service asks the provider and applies the result to Aurora and Redis itself. When the hold's time runs out, the worker-service's hold timer asks for the same check before anything is freed |

### Attempts and freeing seats

- Each Pay creates a new payment with a new idempotency key; a hold allows **3 attempts**.
- A declined, abandoned or expired payment becomes `FAILED` and uses one attempt. The fan can try again while the hold is valid; the app's next poll shows how many attempts are left.
- After the **third** failure, the same transaction that records it also frees the seats (`AVAILABLE`) and releases the booking. Payment-service then runs the free script, which removes the Redis hold only if it still names this booking (a GA ticket returns to the pool) and appends "freed" to the seat stream, and sets the status to "failed, seats released". The fan starts the whole flow again.

### Edge cases

| Case | What happens |
|---|---|
| Double click on "Pay", or the network drops | The same idempotency key hits the unique key in the database and returns the payment already in progress |
| The hold would expire while the bank is still checking | At the expiry, the worker-service's timer asks payment-service to check with the provider. Still processing: the hold is extended by 5 minutes, at most twice; then payment-service cancels the payment at the provider and the seats are freed |
| The webhook arrives before the app is back from 3-D Secure | The state is already in Aurora and Redis, so the first poll shows the tickets |
| The payment succeeds after the hold was freed | Marking the seats `SOLD` changes no rows, so the payment becomes `REQUIRES_REFUND` and, in the same transaction, a refund job is written to the outbox; the worker-service has it refunded and e-mails the fan |
| A pod crashes after creating the payment at the provider | The payment stays `INITIATED`; a retry reuses the provider's idempotency key and gets the same provider payment, and the worker-service's every-minute audit sends any payment left `INITIATED` to payment-service to check |
| A forged or repeated webhook | A bad signature is rejected; a provider event already recorded is ignored |
| The hold vanished from Redis before Pay (taken in a Redis failover's last second) | Pay answers "hold expired" before anything is charged, and the fan picks again |
| Two fans check out the same seat (Redis lost one hold, and another fan held the seat) | The conditional claim lets only one checkout in; the other fan is told to pick again before any payment is created |
| Replication to the failover copy stalls when a sale commits | The sale is confirmed once its change event is acknowledged by MSK in another region; confirmation takes a few seconds longer |
| The home region is lost after a sale commits but before its copy has it | The fan was never told "confirmed"; the provider's record restores the sale before sales reopen (§5) |

---

## 4. Background jobs

Payment-service runs no background work itself. Any follow-up is written as an **outbox entry in the same transaction** as the change that needs it, queued on SQS right after the commit, and run by the [worker-service](worker-service.md)'s Lambda functions; an outbox relay every minute sends any entry whose message was not sent. In the other direction, the worker-service calls payment-service whenever a job needs the provider, because payment-service alone holds the provider keys.

| Payment-service writes to the outbox | In the same transaction as |
|---|---|
| **Send tickets** (e-mail and SMS) | Payment `SUCCEEDED`, seats `SOLD`, booking created |
| **Refund** | Payment `REQUIRES_REFUND` |

| The worker-service calls payment-service to | When |
|---|---|
| **Check a payment** with the provider and apply the result | A hold's time runs out with its payment still `PROCESSING`; the audit finds a payment stuck `INITIATED` |
| **Cancel a payment** at the provider and mark it `FAILED` | A hold has been extended twice and its payment is still `PROCESSING` |
| **Refund a payment** (with a refund idempotency key, so a repeat never refunds twice) and mark it `REFUNDED` | A refund job runs |
| **Reconcile** a day's payments against the provider's records | Nightly, and after a region failover |

Freeing the seats of a hold that was never paid is the worker-service's hold-expiry timer, not payment-service's. Payment-service frees seats only after the third failed payment, in the same transaction that records it. Both use the same shared seat module, so the release rule exists once.

## 5. Reconciliation

- **Late webhook:** after 15 seconds of polling (asked by the gateway), or when a hold's time runs out (asked by the worker-service's hold timer): ask the provider once and apply the result.
- **Nightly:** a worker-service schedule asks payment-service to match every payment of the day against the provider's records; any difference is fixed through the outbox and reported.
- **After a region failover:** sales for the moved events stay paused until every payment the provider confirmed is matched to a booking. A sale that committed but never reached the failover copy was never confirmed to its fan; it is restored as `SOLD` from the provider's record, which names its booking and tickets, before its seats can be sold again. A checkout lost the same way is restored from the same record if its payment went on to succeed. The automated regional failover starts this as a worker-service job.

## 6. Security

- **Card data never touches Dhoomdhaam.** It is entered in the provider's SDK components and 3-D Secure screens and sent straight to the provider.
- **Webhooks are trusted only after verification:** signature on the raw bytes, timestamp tolerance, each provider event recorded once, amount, currency and hold matched.
- **Secrets:** provider API keys and webhook signing secrets live in AWS Secrets Manager, rotated automatically.
- **Network:** reachable only from the api-gateway and the worker-service (Kubernetes network policy and mTLS); calls the provider only over TLS.
- **Never inside a transaction:** no database connection is held open during a call to the provider.

## 7. When something fails

| Failure | What happens |
|---|---|
| The provider is down | A circuit breaker opens; new payments go to the market's secondary provider, payments in progress stay with theirs, and holds stay valid |
| The provider is slow to create a payment | The call has a deadline; Pay fails cleanly, and the payment left `INITIATED` is found by the audit and checked |
| A webhook is late or lost | The provider retries it; payment-service also asks the provider directly (§5) |
| The worker-service is down | Follow-up jobs wait in their SQS queues and the outbox; tickets e-mails and refunds are late, never lost. Payments themselves are unaffected |
| Redis is unavailable | Status polls fall back to Aurora through payment-service; a hold taken straight in the database while Redis was down is checked out there; a Redis step lost after a commit is retried with its job and repaired by the worker-service's audit within a minute |
| Aurora writer failover (under 30 s) | Webhooks wait in the inbox until the cell takes them; Pay answers "try again", and holds keep their seats in Redis meanwhile |
| The failover copy can't confirm | Sales are confirmed by cross-region MSK acknowledgment instead (§3) |
| A whole region fails | Webhooks wait in the inbox of the region that received them and are forwarded once the cell's name points at its failover region, the nearest region running Dhoomdhaam; reconciliation runs before sales reopen |

## 8. Scaling

- A payment start costs one checkout transaction, one small write and one provider call; a webhook costs one transaction; the LSN poller checks durability for every pending sale at once, with no query to the failover copy.
- Separate pod groups and connection pools for starting payments, webhooks and the worker-service's calls, so a burst of webhooks cannot slow new payments.
- A concurrency limit per provider, so one slow provider cannot use up every pod.

## 9. Observability

- Checkouts, and claims refused because a seat was taken; payments started, succeeded and failed per provider; time from `PROCESSING` to webhook; time for a sale to reach a second region.
- Late webhooks reconciled, rejected webhooks, polls per payment.
- Refunds of late successes; payment checks asked by the gateway and the worker-service.
- Traces from the Pay request through the provider call and the webhook, continued by the worker-service's jobs.
