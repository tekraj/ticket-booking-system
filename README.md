# Dhoomdhaam (धूमधाम) — Global Event Ticket Booking System Architecture

> *"धूमधाम भइराछ!"* (*Dhoomdhaam vairax!*): what our professor used to say when things were in full swing. That's the feeling of a sold-out show, and the name of this platform.

> A global ticket booking platform for events of every kind (concerts, sports, festivals, theatre) that guarantees **no ticket is ever sold twice**, even when thousands of fans on different continents click "Buy" at the same moment.

| | |
|---|---|
| **Status** | Architecture blueprint v1.1 · 2026-12-13 |
| **Requirements** | [REQUIREMENTS.md](docs/requirements/REQUIREMENTS.md) |
| **Cost** | [COST.md](docs/cost/COST.md) |
| **Service designs** | [api-gateway](docs/services/api-gateway.md) · [payment-service](docs/services/payment-service.md) · [worker-service](docs/services/worker-service.md) · [websocket-service](docs/services/websocket-service.md) |
| **Platform** | AWS, three regions × 3 Availability Zones (AZs), cells inside each region, Amazon EKS, Aurora PostgreSQL, ElastiCache for Redis, AWS Lambda with SQS and EventBridge Scheduler |

**Contents:** [1. Summary](#1-executive-summary--architectural-vision) · [2. Requirements](#2-how-the-architecture-meets-the-requirements) · [3. Architecture & flows](#3-high-level-architecture) · [4. Services](#4-services) · [5. Data](#5-data--double-booking) · [6. Integration](#6-integration) · [7. Security](#7-security--compliance) · [8. Reliability](#8-reliability--performance) · [9. Observability](#9-observability) · [10. CI/CD](#10-cicd--deployment) · [11. Trade-offs](#11-trade-offs--local-development)

---

## 1. Executive Summary & Architectural Vision

A hot on-sale brings tens of thousands of fans from every continent in the same second, all competing for a few thousand seats. Dhoomdhaam must sell each ticket **exactly once**, keep the on-sale **fair**, and **stay up**. Seven ideas make that work:

1. **One home cell per event.** A cell is a self-contained booking core: its own Aurora database, Redis and payment and job services. Each region runs several cells, and every Reserve and Pay for an event, from any country, is decided in that event's cell.
2. **Failures stay inside one cell.** A database failover, a Redis failure or a bad release touches only that cell's events, never the whole region.
3. **Reads stay local, writes go home.** Every region keeps a read-only copy of every cell, so fans browse from the nearest region.
4. **Redis is fast, the database is final.** A Redis seat lock settles a race in about a millisecond; one Aurora transaction confirms every claim.
5. **Payments start synchronously and are confirmed asynchronously.** Pay returns in a few hundred milliseconds, the payment provider's signed webhook confirms it, and the app polls a status kept in Redis. No request waits for the bank.
6. **Failover is a switch, not a rebuild.** Each cell's standby already runs in another region with its capacity reserved; moving a cell flips one routing control and needs no other AWS change.
7. **A live seat map everywhere.** Each change is published once and pushed over WebSockets from every region, typically within 100–250 ms.

---

## 2. How the Architecture Meets the Requirements

| Requirement | How Dhoomdhaam meets it | See |
|---|---|---|
| **No double-booking** | One cell per event, written only by the region holding its write lease → Redis seat lock → conditional claim in that cell's Aurora writer. Idempotency keys and database constraints stop the same fan booking twice | [§5.2](#52-preventing-double-booking) |
| **Book several tiers at once** | Reserve locks all chosen seats across tiers, all or nothing, and holds them for 10 minutes | [§3.3](#33-key-flows) |
| **Available tickets and per-tier counts** | Read at the nearest edge or region, then kept live over WebSockets | [§3.3](#33-key-flows) |
| **Unpaid tickets return to sale** | Free again at the exact expiry time, 10 minutes after Reserve (extended by 5 minutes, at most twice, while a payment is processing), or after the third failed payment. A timer releases the hold within seconds, and a sweeper within a minute | [§3.3](#33-key-flows) |
| **Fair on-sales** | One waiting room per event; each fan's place is a signed token, so the order survives any failure. Admissions follow the cell's health | [§3.3](#33-key-flows) |
| **Clean, functional UI** | One React app: event page, live seat map, seat and tier picker, hold countdown, provider checkout, waiting room, my bookings | [§4](#4-services) |
| **99.99% availability** | Cells limit any failure to a small share of bookings; AZ failures recover in seconds; a lost region's cells move to their standby in about 6 minutes. A downtime budget per failure keeps the total under 4.3 minutes a month | [§8.1](#81-availability) |
| **1M daily users, 50k concurrent** | Edge cache, readers and stateless pods scale out in every region; the waiting room protects each cell's writer | [§8.2](#82-scale) |
| **Booking p95 < 500 ms** | One round trip to the event's cell: Reserve ≈ 110–320 ms, Pay ≈ 230–440 ms | [§8.3](#83-latency) |
| **No confirmed sale lost** | Every commit is stored in three AZs; cross-region loss is capped at a few seconds and restored from the provider's records before sales reopen | [§8.4](#84-backups-and-disaster-recovery) |

---

## 3. High-Level Architecture

### 3.1 Global view

```mermaid
flowchart TB
  FAN["Fans worldwide<br/>React app"]
  CF["CloudFront + AWS WAF<br/>app files, 1 s cache, routes by cell"]
  GA["Global Accelerator<br/>WebSockets"]
  ARC[("Route 53 + ARC<br/>cell → active region")]
  FAN -->|"pages, queries, Reserve, Pay"| CF
  FAN <-->|"live updates"| GA
  CF -.->|"resolves cell name"| ARC

  subgraph USE["us-east-1 · cells us-1, us-2"]
    USAPP["EKS services"]
    USDB[("Cell Aurora writers + readers")]
    USAPP --> USDB
  end
  subgraph EUC["eu-central-1 · cells eu-1, eu-2"]
    EUAPP["EKS services"]
    EUDB[("Own cells + copies of us-1, us-2<br/>us-1 standby")]
    EUAPP --> EUDB
  end
  subgraph APS["ap-south-1 · cells ap-1, ap-2"]
    APAPP["EKS services"]
    APDB[("Own cells + copies of us-1, us-2<br/>us-2 standby")]
    APAPP --> APDB
  end

  CF -->|"Reserve, Pay for Concert X (cell us-1)<br/>from any country"| USAPP
  CF -->|"queries from fans in Asia"| APAPP
  GA -->|"nearest region"| APAPP
  USDB -->|"Global Database, under 1 s"| EUDB
  USDB -->|"under 1 s"| APDB
  USAPP -->|"seat changes, Redis pub/sub"| EUAPP
  USAPP -->|"seat changes"| APAPP
```

- **Cells.** Each region runs two or more cells and adds cells as volume grows. catalog-service places each event in a cell of the region nearest its venue (the Americas in us-east-1, Europe and Africa in eu-central-1, Asia and Oceania in ap-south-1); an event expected to draw a mega on-sale gets a cell of its own. Only the cell's Aurora writer can change the event's tickets.
- **Read-only copies and standbys.** Aurora Global Database copies every cell to the other two regions, under a second behind. One of those copies is the cell's **standby**: its services already run there at small size, with capacity reserved for full size.
- **Routing.** The event id names its cell, so the edge routes without a lookup. Each cell has a name in Route 53 that points at its active region; Amazon Application Recovery Controller (ARC) flips it during a failover. A region writes to a cell only while it holds that cell's **write lease**, read from ARC.
- **Personal data.** Fan profiles live in the fan's own region and are never copied to another; cells hold only pseudonymous fan ids.

| Request | Served by | Fan in Mumbai, event in New York |
|---|---|---|
| App files, images | Nearest CloudFront edge | 10–20 ms |
| Public queries: event page, seat map, counts | Nearest edge (1 s cache), else the nearest region's readers | 10–50 ms |
| My bookings | Nearest region's api-gateway and readers | 20–50 ms |
| Reserve, Pay, payment status | The event's cell, in its active region; the request crosses the ocean once | ≈ 320 ms |
| Payment provider webhooks | Any region: stored in its inbox, then forwarded to the payment's cell | — |
| Live updates | Nearest region's websocket-service | 100–250 ms after the change |

### 3.2 Inside a region

```mermaid
flowchart LR
  CF["CloudFront"] --> GW["api-gateway<br/>tRPC + webhook routes"]
  GA["Global Accelerator"] --> WS["websocket-service<br/>Centrifugo"]
  GW <--> RL[("Regional Redis<br/>rate limits")]
  GW -->|"webhooks"| INB[("Webhook inbox<br/>SQS")]
  GW --> CAT["catalog-service"]
  GW -->|"queries"| CP[("Copies of other<br/>regions' cells")]
  subgraph CELL["Cell (one of several in the region)"]
    BR[("Booking Redis<br/>locks, pools, waiting room,<br/>idempotency, payment status")]
    PS[("Pub/sub Redis")]
    W[("Aurora writer<br/>+ outbox")]
    RD[("Aurora readers")]
    PAY["payment-service"]
    WK["worker-service<br/>Lambda functions"]
    Q[("SQS<br/>hold timers, jobs")]
    PAY --> W
    PAY --> BR
    PAY -->|"jobs"| Q
    Q --> WK
    WK -->|"free unpaid seats, outbox"| W
    WK -->|"checks, refunds"| PAY
    WK --> BR
  end
  GW <--> BR
  GW -->|"holds"| W
  GW -->|"timer message"| Q
  SCH["EventBridge Scheduler<br/>sweeper, relay, audit"] --> WK
  GW -->|"queries"| RD
  GW -->|"Pay, forwarded webhooks"| PAY
  PAY <--> PSP["Payment providers<br/>primary + secondary"]
  WK --> NOT["notification-service<br/>SES, SNS"]
  PS -->|"seat changes, batched by the seat-feed relay"| WS
  CAT --> W
```

Only the **api-gateway** and the **websocket-service** are public. Everything else sits in private subnets.

| Tier | AWS service | Setup in every region |
|---|---|---|
| Services | Amazon EKS | Shared by the region: api-gateway, websocket-service, catalog-service, notification-service. Per cell: payment-service. Sized to lose one AZ without scaling; Horizontal Pod Autoscaler and Karpenter add room above that |
| WebSockets | Centrifugo (open source) on EKS + Network Load Balancer + Global Accelerator | A Centrifugo cluster with its own Redis, fed by a seat-feed relay that batches every cell's changes; scaled on open connections |
| Database | Aurora PostgreSQL Global Database + RDS Proxy | Per cell: 1 writer + 3 readers over 3 AZs, with a managed RPO. Copies of other regions' cells: Serverless v2 readers that grow with local reads; a standby copy also keeps a writer-sized instance |
| Redis | ElastiCache for Redis | Per cell: a booking Redis and a pub/sub Redis. Per region: a rate-limit Redis. All multi-AZ, a replica per shard |
| Background jobs | AWS Lambda + SQS + EventBridge Scheduler | Per cell: the worker-service functions, queues for hold timers, tickets and refunds (each with a dead-letter queue), and schedules for the sweeper, outbox relay and audit. They act only in the region holding the cell's write lease |
| Webhooks | Amazon SQS | One inbox per region |
| Routing | CloudFront Functions + Route 53 + ARC | Cell from the event id; cell name → active region; write leases |
| Identity | Amazon Cognito + AWS KMS | A user pool per region; session tokens signed with a multi-region key |
| Network | AWS Cloud WAN | Private links between regions for pub/sub and forwarding |

### 3.3 Key flows

**Reserve and pay (happy path):**

```mermaid
sequenceDiagram
  autonumber
  participant UI as React app
  participant GW as api-gateway
  participant PAY as payment-service
  participant PSP as Payment provider
  participant WS as websocket-service
  UI->>GW: Reserve seats (idempotency key)
  Note over GW: Cell's Redis lock → one Aurora transaction:<br/>hold for 10 min, then a timer message<br/>delayed to the hold's expiry
  GW-->>UI: held for 10 minutes
  GW-)WS: "held" (Redis pub/sub)
  UI->>GW: Pay (idempotency key)
  GW->>PAY: forward to the event's cell
  PAY->>PSP: create payment
  PAY-->>UI: PROCESSING + client secret
  UI->>PSP: complete in provider SDK (3-D Secure, wallet, UPI)
  PSP->>GW: signed webhook → inbox → payment's cell
  GW->>PAY: forward from the inbox
  Note over PAY: one transaction: payment SUCCEEDED,<br/>seats SOLD, "send tickets" job
  PAY-)WS: "sold" (Redis pub/sub)
  UI->>GW: poll payment status (from Redis)
  GW-->>UI: SUCCEEDED, show tickets
```

**Life of a seat:**

```mermaid
stateDiagram-v2
  [*] --> AVAILABLE
  AVAILABLE --> HELD: Reserve, 10 minutes
  HELD --> HELD: payment still processing at expiry, +5 minutes (at most twice)
  HELD --> SOLD: webhook confirms payment
  HELD --> AVAILABLE: expired unpaid, or 3rd failed payment
  SOLD --> [*]
```

**Every flow at a glance:**

| Flow | What happens | Full design |
|---|---|---|
| **Browse** | Public queries are served from the nearest edge's 1-second cache, else the nearest region's Aurora readers. The app opens one WebSocket to the nearest region and gets a snapshot of held and sold seats, then only the seats that change | [websocket-service](docs/services/websocket-service.md) |
| **Waiting room** | Switches on for a scheduled hot on-sale, or by itself when demand passes what the cell can take. Fans queue in the event's cell with a random place for early arrivals, held as a signed token by the app. Admissions follow the writer's health and need a signed token for Reserve | [api-gateway §7](docs/services/api-gateway.md#7-waiting-room) |
| **Reserve** | The button is disabled while the request runs. Rate limit and idempotency check → the cell's Redis locks the seats as *processing* (1 min) → one transaction claims them only if still free, holds them for 10 min → the lock becomes the 10-min hold lock → "held" is published with its expiry time, and a timer message is queued for that time | [api-gateway §4](docs/services/api-gateway.md#4-reserve-flow) |
| **Pay** | Repeat check on the idempotency key → payment `INITIATED` → created at the market's provider (the secondary if the primary is down), outside any transaction → `PROCESSING` → client secret returned. The fan completes the payment in the provider's SDK | [payment-service §3](docs/services/payment-service.md#3-pay-flow-started-synchronously-confirmed-asynchronously) |
| **Confirm** | The gateway checks the webhook's signature, stores it in its region's inbox and answers at once → it is forwarded to the payment's cell and recorded once → one transaction: payment `SUCCEEDED`, seats `SOLD`, booking, "send tickets" job → status written to Redis, "sold" published. The app polls every 1.5–3 s; if no webhook arrives within 15 s, payment-service asks the provider | [payment-service §3](docs/services/payment-service.md#3-pay-flow-started-synchronously-confirmed-asynchronously) |
| **Payment fails** | Each failure uses one of 3 attempts. The third frees the seats in the same transaction → "freed" is published → the fan starts again | [payment-service](docs/services/payment-service.md#attempts-and-freeing-seats) |
| **Hold expires** | At the expiry time the seat is already free to every Reserve, query and screen. Within seconds, the worker-service's timer (an SQS message delayed to the expiry) frees it in the database, records it in seat history, publishes "freed" and tells the fan. A payment still processing extends the hold by 5 minutes, at most twice. A sweeper every minute catches anything missed | [worker-service §3](docs/services/worker-service.md#3-hold-expiry-freeing-seats-that-were-not-paid) |
| **Late success** | A payment that succeeds after its hold was freed → `REQUIRES_REFUND` → refund job → `REFUNDED`, and the fan is e-mailed | [worker-service §5](docs/services/worker-service.md#5-follow-ups) |
| **New event** | An organizer creates it → catalog-service places it in a cell, and its id names that cell | — |
| **Cell failover** | Fence the old region → promote the standby copy → point the cell's name at the standby → rebuild Redis and reconcile with the provider → resume, in about 6 minutes | [§8.4](#84-backups-and-disaster-recovery) |

---

## 4. Services

| Component | Role | Design |
|---|---|---|
| **web-app** (React, TypeScript) | Event page, live seat map, picker, hold countdown, checkout in the provider's components, waiting room, my bookings | — |
| **api-gateway** (Node.js, tRPC) | The only public API: auth, rate limits, idempotency, waiting room, every query. Takes holds itself in the event's cell, sends payments to the cell, stores webhooks in its region's inbox, and answers payment status from the cell's Redis | [api-gateway.md](docs/services/api-gateway.md) |
| **payment-service** (Node.js, one per cell) | Owns payments: starts them with the market's primary or secondary provider, confirms them from webhooks, counts attempts. The only service that talks to the providers | [payment-service.md](docs/services/payment-service.md) |
| **worker-service** (Node.js on AWS Lambda, one set per cell) | All background work, triggered by SQS and EventBridge Scheduler: hold-expiry timers and the sweeper, outbox relay, tickets, refunds, audits, failover rebuild and reconciliation. No servers and no workflow engine | [worker-service.md](docs/services/worker-service.md) |
| **websocket-service** (Centrifugo + a Node.js seat-feed relay) | Pushes seat changes to fans from the nearest region, and each fan's own hold updates on a personal channel; recovers missed changes on reconnect; changes no data | [websocket-service.md](docs/services/websocket-service.md) |
| **catalog-service** (Node.js) | Events, venues, tiers and prices; chooses each event's cell | — |
| **notification-service** (Node.js) | Ticket and refund messages through Amazon SES (e-mail) and Amazon SNS (SMS), with contact details read from the fan's own region | — |

**Stack:**
- **Monorepo:** Turborepo with `apps/web`, `apps/api-gateway`, `services/*` and shared `packages/*` (tRPC types, Redis scripts, seat changes, job definitions).
- **Frontend:** React, TypeScript, Vite, tRPC and TanStack Query, the provider's web SDK; served from S3 through CloudFront.
- **Backend:** Node.js and TypeScript, with Zod validation and mTLS between services; Centrifugo (open source) for WebSockets, with its JavaScript SDK in the app.
- **Data and jobs:** Aurora PostgreSQL Global Database with RDS Proxy, ElastiCache for Redis, AWS Lambda, Amazon SQS, EventBridge Scheduler, S3.
- **Payments:** two providers per market (Stripe, Adyen, Razorpay or PayPal) through API, SDK and signed webhooks; a PSP simulator in development.

---

## 5. Data & Double-Booking

### 5.1 Where data lives

| Store | Holds |
|---|---|
| **Aurora writer** (one cluster per cell) | Tickets, holds, bookings, payments, seat history, outbox, catalog of the cell's events: the source of truth |
| **Aurora readers** (every region) | Every query that the edge cache doesn't answer |
| **Booking Redis** (per cell, multi-AZ) | Idempotency keys, seat locks and GA pools, waiting room, payment status for polling (Aurora is its fallback). Never a copy of other database data |
| **Pub/sub Redis** (per cell) and **rate-limit Redis** (per region) | Seat changes; rate limits |
| **Cognito** (fan's own region) | Fan profiles and contact details, never copied to other regions |
| **SQS** | Per region: webhooks not yet delivered to their cell. Per cell: hold timers, and ticket and refund jobs waiting to run |
| **S3** | Backups and archives of past events |

```mermaid
erDiagram
  EVENT ||--|{ TIER : "VIP, FRONT_ROW, GA"
  TIER ||--|{ TICKET : contains
  USER ||--o{ HOLD : places
  HOLD |o--o{ TICKET : "one owner per ticket"
  HOLD ||--o{ PAYMENT : "up to 3 attempts"
  HOLD ||--o| BOOKING : "when paid"
```

- **Consistency.** Sales are strongly consistent: one writer per event (its cell's), ACID, commits stored in three AZs. What fans *see* is eventually consistent: copies are under a second behind, the edge cache one second, and screens update live. A stale screen can lead to "just taken", never to an oversell.
- **Retention.** Idempotency keys 24 h; seat locks expire with their hold; bookings, payments and seat history 7 years (archived to S3); backups 35 days.

### 5.2 Preventing double-booking

Three ways a ticket could be sold twice, all settled in the event's cell:
- **The same fan twice** (double click, retry, refresh): disabled button, idempotency key, unique constraints.
- **Two fans, same seat:** a Redis seat lock picks one winner in about a millisecond; the database confirms.
- **Two fans, two continents:** both requests reach the same cell, so it is the same race as above.

| # | Layer | Where | Stops |
|---|---|---|---|
| 1 | **One cell, one writer, one lease** | Edge + write lease | Two regions deciding the same ticket, even during a failover |
| 2 | **Button disabled in flight** | React app | Accidental double clicks (UX only, never trusted) |
| 3 | **Waiting room + rate limits** | Redis | Floods and bots |
| 4 | **Idempotency key** | Redis + Aurora | Retries creating a second hold or charge |
| 5 | **One action at a time** | Redis | A second Reserve from the same fan with a different key |
| 6 | **Seat lock** (1 min processing → 10 min hold) | Redis | Two fans for one seat: the first lock wins, the other gets "just taken" with alternatives |
| 7 | **Conditional claim** | Aurora writer | A seat claimed only if still free, so a lock lost in a Redis failover is harmless |
| 8 | **Constraints** | Aurora writer | One owner per ticket, one active hold per fan per event, unique idempotency keys |
| 9 | **Audit every minute** | worker-service | Drift between Redis and the database is repaired from the database; a mismatch inside the database pauses that event's sales and pages on-call |

```mermaid
sequenceDiagram
  participant A as Alice
  participant B as Bob
  participant GW as api-gateway
  participant RD as Redis
  participant DB as Aurora writer
  par same instant
    A->>GW: reserve A12
    GW->>RD: lock A12 for Alice
    RD-->>GW: locked
  and
    B->>GW: reserve A12
    GW->>RD: lock A12 for Bob
    RD-->>GW: already locked
    GW-->>B: just taken, nearest free seats offered
  end
  GW->>DB: claim A12 only if still free
  DB-->>GW: claimed
  GW-->>A: held for 10 minutes
```

Losers never reach the database, so 500 fans racing for 100 GA tickets produce exactly 100 holds. A fan in Mumbai and one in New York clicking the same seat are decided by arrival order at the cell. Mumbai's read-only copy only affects what that fan *sees*, never who wins. Payments are protected the same way: the same key returns the same payment, the provider gets our payment id as its own idempotency key, and a hold is never freed while its payment is processing.

---

## 6. Integration

| From → to | Style | Notes |
|---|---|---|
| App → api-gateway | Synchronous tRPC over HTTPS | One round trip per action |
| App → api-gateway: payment status | Polling every 1.5–3 s, up to 30 s | Read from the cell's Redis in ~2 ms |
| api-gateway → payment-service (in the event's cell), catalog-service | Synchronous internal call, mTLS | Deadlines, circuit breakers, idempotency key passed through |
| Payment provider → payment-service | Signed webhook → the receiving region's inbox → the payment's cell | Acknowledged once stored; forwarded until delivered; each event recorded once |
| Any service → background work | Outbox entry (or the hold's expiry time) committed with the change → SQS message after the commit → worker-service on Lambda | A sweeper and an outbox relay every minute catch any message not sent; every job is safe to run twice |
| Seat changes → fans | Redis pub/sub → WebSocket | Published once in the cell, pushed from every region |

**Rules.** Only the api-gateway and the websocket-service are public. No request waits for a bank. Background work goes only through the outbox. Every call has a deadline and every action is idempotent, so retries are safe; each service retries at most once per call, with jittered backoff and within a retry budget, and apps back off with jitter too, so a recovering writer is never flooded.

**External systems.** Payment providers (API, SDK, webhooks), Amazon SES and SNS (e-mail, SMS) and CloudFront (static app). Each sits behind an adapter; payments have a primary and a secondary provider per market.

---

## 7. Security & Compliance

| Area | Design |
|---|---|
| **Exposure** | Browsers reach only CloudFront, Global Accelerator and the provider's own components; providers reach only the webhook routes. Everything else is private |
| **Identity** | OIDC sign-in (Cognito user pool in the fan's region, PKCE). The api-gateway then issues short-lived session tokens signed with a multi-region KMS key, checked and renewed in any region; roles plus ownership checks |
| **Webhooks** | Signature checked on the raw bytes before the inbox and again in payment-service, old or repeated events rejected, amount and hold matched; WAF limits the routes to provider IP ranges |
| **Service to service** | mTLS, network policies (payment-service accepts calls only from the gateway and the worker-service), an IAM role per pod and per function, a subscribe-only Redis user across regions |
| **Data** | TLS 1.3 in transit, KMS encryption at rest, secrets in AWS Secrets Manager replicated to each cell's standby region (provider API keys held only by payment-service), pseudonymous ids in cells, personal data encrypted and kept in the fan's region |
| **Abuse** | WAF Bot Control and CAPTCHA, Shield Advanced, per-user limits, 8 tickets and one active hold per fan per event, admission tokens bound to user and event |
| **Compliance** | PCI DSS: card data goes straight to the provider and never touches Dhoomdhaam. GDPR/CCPA and India's DPDP Act (personal data stays in its region), SOC 2 controls, all-in pricing (FTC), BOTS Act and WCAG 2.2 AA |

---

## 8. Reliability & Performance

### 8.1 Availability

**How 99.99% is measured.** Booking availability is the share of valid Reserve, Pay and payment-status requests that succeed, measured at the edge over 30 days across all events. "Just taken" and a card decline count as successes; provider outages and paused events count as failures. 99.99% leaves 0.01% of requests: the equivalent of about **4.3 minutes** of full outage a month.

**How the budget is spent.** Each failure costs its duration × the share of bookings it touches. Cells keep that share small: one cell carries about a sixth of bookings.

| Failure | Expected | What it touches | Budget used per month |
|---|---|---|---|
| Aurora writer failover | ≤ 2 a month | One cell, writes pause < 30 s | ≈ 10 s |
| Booking Redis failover | ≤ 2 a month | One cell, a few seconds | ≈ 2 s |
| An AZ impaired | ≤ 1 a month | Requests in flight, plus failovers of cells whose writer or Redis primary was there | ≈ 15 s |
| A bad release | ≤ 2 a month | One cell's or one region's canary until automatic rollback | ≈ 10 s |
| A payment provider down | ≤ 1 a month | One market until the secondary provider takes over (~1 min) | ≈ 20 s |
| **Normal month** | | | **≈ 1 min** |
| A whole region lost | ≤ 1 a year | Its cells (a third of bookings) for ~6 min | ≈ 2 min in that month: **≈ 3 min total** |

A data-corruption restore is not in the budget: it would break the month. It is prevented (backward-compatible migrations, released cell by cell, reviewed data fixes) and, if it happens, limited to one cell's events.

**What happens when something fails:**

| If this fails | What happens | Fan impact |
|---|---|---|
| A pod or node | Pods spread over 3 AZs; EKS reschedules them; calls are retried with the same key | None |
| An AZ | Each region already runs enough to lose one AZ without scaling. Zonal autoshift moves traffic away from an impaired AZ, and writers and Redis primaries there fail over | Requests in flight retried; writes in the affected cells pause < 30 s |
| A cell's Aurora writer | A reader in another AZ is promoted; RDS Proxy holds connections; no committed data is lost. The waiting room pauses admissions and ramps back up | That cell's writes pause < 30 s |
| A cell's booking Redis primary | A replica is promoted in seconds; lost locks are caught by the database claim and repaired by the audit; waiting-room order survives in fans' signed place tokens | That cell's reserves slower briefly |
| A cell's booking Redis, for longer | The waiting room stops admitting and fans keep their place; Reserve for that cell's other events runs on the database alone, with a cap on concurrent claims | Slower reserves; queued on-sales wait |
| Rate-limit or pub/sub Redis | Rate limits fall back to WAF rules; screens fall back to re-reads every few seconds | None for booking |
| Payment provider | Circuit breaker opens; new payments go to the market's secondary provider; holds stay valid | A different checkout for about a minute |
| Webhook delivery | Webhooks wait in the receiving region's inbox until the cell takes them; payment-service asks the provider after 15 s | Longer "confirming" |
| worker-service (Lambda, SQS, Scheduler) | Messages wait in their queues and are retried; the sweeper and outbox relay catch anything missed within a minute. Seats still return on time, because expired holds count as free, Redis locks expire on their own and screens keep their own timers | Late e-mails |
| websocket-service | Devices reconnect to another pod or region and get a snapshot | Updates pause 1–2 s |
| Cognito in one region | Signed-in fans keep their session tokens, renewed by any region; only new sign-ins in that region wait | New sign-ins only |
| **A whole region** | Browsing moves to the next region at once; each of its cells fails over to its standby (§8.4) | Booking for those cells pauses ~6 min |

### 8.2 Scale

- **Reads (10–20k/s):** the edge's 1-second cache absorbs repeated public queries; the rest are served in each fan's region, where Aurora readers scale out (up to 15 per cluster).
- **Writes:** the waiting room admits ~300 buyers/s per hot event, slower when the writer is under strain, and only lock winners reach the writer. Each cell has its own writer, a mega on-sale gets a cell of its own, and new cells are added as volume grows.
- **Payments:** no open connection per payment; a poll is a 2 ms Redis read.
- **50k WebSockets:** spread over Centrifugo pods in every region, with spare room for a neighbor region's fans.
- **Background jobs:** Lambda scales with each queue's depth, with a cap per queue so a burst of expiries can't flood a cell's writer.
- **Spare capacity:** every region carries enough to lose an AZ without scaling, and each cell's standby region holds reserved capacity for that cell.
- **Spikes:** capacity is raised before every scheduled on-sale, and the waiting room switches on by itself for an unscheduled one. Under extreme load, history and analytics are shed first; holds, payments and webhooks are never shed.

### 8.3 Latency

| p95 | Fan near the event's cell | Fan on another continent |
|---|---|---|
| **Reserve** | ≈ 110 ms | ≈ 320 ms |
| **Start payment** | ≈ 230 ms | ≈ 440 ms |
| **Payment status poll** | ≈ 45 ms | ≈ 250 ms |
| **Queries** | 10–50 ms | 10–50 ms (own edge or region) |

Reserve is one backbone round trip (40–245 ms), plus Redis (5 ms), one transaction (15 ms) and publishing (10 ms). Pay adds the provider's API (~120 ms). The bank's checks happen in the provider's SDK, outside any request. After a failover, a cell answers from its standby region, so its nearby fans pay one ocean crossing until it moves back.

### 8.4 Backups and disaster recovery

| Scenario | Data loss (RPO) | Recovery (RTO) |
|---|---|---|
| Server or AZ failure | 0 | < 30 s |
| Region lost | A few seconds at most (managed RPO), restored from provider records before sales reopen | ~6 min |
| Bad change or corruption | Point-in-time restore (35 days, copied to a second region), one cell | ~1 h for that cell's events |
| Booking Redis lost | Nothing needed: locks and pools are rebuilt from the database; queues from fans' place tokens | Minutes |

**Cell failover** (runbook in ARC, drilled every quarter for each cell):

| Step | What happens | Time |
|---|---|---|
| 1. Detect | Cell health is checked from all three regions; on-call confirms the prepared plan | ≤ 2 min |
| 2. Fence | ARC moves the cell's write lease to the standby region. The old region stops writing to the cell within seconds, and stops on its own if it can't renew the lease | < 30 s |
| 3. Promote | Aurora Global Database promotes the standby copy; the old cluster comes back only as a copy | ~1 min |
| 4. Route | The cell's Route 53 name now points at the standby region; the edge, webhook forwarding and websocket pods follow it. No CloudFront or other AWS configuration changes | ~1 min |
| 5. Restore | The standby's worker-service rebuilds the cell's Redis locks and pools from the database, reconciles every payment the provider confirmed since the start of the loss window; its sweeper and outbox relay pick up every expired hold and unsent job from the promoted database | ~1 min |
| 6. Resume | Queued fans rejoin the waiting room in their places; admissions ramp back up | seconds |

---

## 9. Observability

- **Tracing:** OpenTelemetry from the browser through every service, webhook and job, across regions.
- **Metrics** (Managed Prometheus and Grafana): rate, errors and duration per endpoint and per cell; Aurora and Redis saturation; cross-region copy lag; holds per second, lost races, conversion; payment success per provider and webhook delay; inbox, outbox and job-queue backlog; time from hold expiry to release; change-to-screen latency; budget used this month.
- **Logs:** structured JSON in CloudWatch, with trace id and no personal data.
- **Synthetics:** canaries on three continents browse, reserve and pay (test mode) against every cell every minute. They also feed the failover health checks.

| SLO | Target |
|---|---|
| Booking availability (§8.1) | 99.99% over 30 days |
| Reserve latency | p95 < 500 ms from every continent |
| Cross-region copy lag | < 1 s |
| Inbox, outbox and job queues | Oldest entry < 1 min |
| Hold release | Within 5 s of expiry; under 2 min at worst |
| Cell failover | < 6 min, proven in every quarterly drill |
| **Double-sold tickets** | **0**: the audit pauses sales and pages on-call |

---

## 10. CI/CD & Deployment

```mermaid
flowchart LR
  PR["Pull request"] --> B["Lint, type-check,<br/>unit tests"]
  B --> IT["Concurrency tests<br/>real Postgres, Redis,<br/>SQS, PSP simulator"]
  IT --> IMG["Signed images<br/>ECR, every region"]
  IMG --> STG["Staging, two regions<br/>end-to-end + failover drill"]
  STG --> PROD["Production<br/>cell by cell, region by region"]
```

- **Quality gate:** the concurrency suite runs two fans for one seat, 500 fans for 100 tickets, double clicks on Reserve and Pay, a Redis failover, early, late, duplicate and forged webhooks, expiry during payment, a lost or duplicate timer message, and a refunded late success.
- **Infrastructure:** Terraform for AWS, Helm for services, Argo CD for GitOps deploys to every regional cluster.
- **Releases:** cell services one cell at a time, shared services one region at a time, each a canary with automatic rollback; Lambda versions shifted gradually, backward-compatible database changes, no deploys during major on-sales.
- **Game days:** AWS Fault Injection Service runs AZ power-interruption and Redis and writer failovers monthly in staging and quarterly in production; every cell fails over to its standby and back once a quarter.
- **Environments:** dev (Docker Compose), staging (two regions) and prod, each in its own AWS account.

---

## 11. Trade-offs & Local Development

### 11.1 Key decisions

| Decision | Gain | Cost |
|---|---|---|
| One home cell per event | One decider per ticket worldwide; any failure touches a sixth of bookings, not a region | More clusters to run; an event can't move cells once on sale |
| Standby on an existing copy, with reserved capacity | Failover in minutes with nothing to scale; no extra region | Reserved capacity paid for all the time; after a failover, nearby fans cross an ocean |
| Failover by ARC routing control and write lease | No AWS console or CloudFront change during an outage; a cut-off region can't keep writing | Lease renewal is one more thing to monitor |
| Aurora Global Database with a managed RPO | Managed failover, 3-AZ storage, sub-second copies, loss capped at seconds | Async copies need reconciliation; commits wait if every copy falls too far behind |
| Serverless v2 readers for copies | Copies cost little when their region is quiet | Cold copies take a moment to grow during a remote on-sale |
| 1-second edge cache on public queries | Viral browsing never reaches the readers | Seat maps up to a second staler; live updates cover it |
| Holds taken in the api-gateway | No extra hop or queue on Reserve | The gateway carries the hold logic and reaches every cell |
| Redis lock + database claim | Races settled in ~1 ms; correct even if Redis loses a lock | Two systems kept in step by the audit |
| Redis split by purpose and cell | A rate-limit or pub/sub storm can't slow seat locks | More, smaller clusters |
| Signed waiting-room places | Queue order survives a Redis or region failure | Tokens must be checked on every admission |
| Sync payment start, async webhook confirm | No connection waits on the bank; works for 3-D Secure, wallets, UPI | The app polls; late webhooks need a provider check |
| Webhook inbox per region | A provider is never held up by a cell's failover | One more hop before confirmation |
| Two providers per market | A provider outage costs a minute, not the on-sale | Two integrations, contracts and reconciliations |
| Personal data in the fan's region | Residency rules met; cells copy only pseudonymous data | Contact details are a cross-region lookup for notifications |
| Background jobs on Lambda, SQS and EventBridge Scheduler | No servers or workflow engine; scales to zero; nothing to replicate across regions, because every job is re-derived from the database | At-least-once delivery, so every job must be safe to repeat; multi-step state lives in the database |
| Timer message per hold + sweeper every minute | Holds released and fans told within seconds of expiry; a lost timer costs at most a minute | Two paths to the same release, kept identical by the shared seat module |
| 10-min hold, +5 min while paying (at most twice), 3 attempts | Time to pay; a slow bank never loses the seat | A seat can be off sale for up to 20 minutes |
| Centrifugo per region, fed by a seat-feed relay | Ready-made WebSockets with reconnect recovery, SDKs and fallbacks; 100–250 ms worldwide, a few bytes per change | No cross-region federation, so a relay feeds each region; sharded Redis pub/sub is a paid (PRO) feature. Comparison: [AWS API Gateway WebSockets vs Centrifugo](docs/services/aws-api-websocket-vs-centrifugo.md) |

**Cost.** Production runs at about $80–110k a month with commitments, or $0.05–0.07 per booking. Resilience is about 35–40% of that, roughly $33–43k for 99.99% instead of 99.95%, and about 40% of the bill can't scale down because it must be in place before a failure. Full model, assumptions and cost levers: [COST.md](docs/cost/COST.md).

**Main risks:** a region outage (standby cells, drilled failover), one writer's limit in a huge on-sale (a dedicated cell, adaptive admission), a failing provider (secondary provider, hold extensions, refunds), bots (WAF, CAPTCHA, limits) and data corruption (cell-by-cell releases, one-cell restores).

### 11.2 Local development environment

Docker Compose runs the whole system on one machine as a single region with one cell:
- the React app and all services;
- PostgreSQL (a writer plus a read replica);
- Redis;
- Centrifugo (one node, Redis engine), which the api-gateway publishes to through a Redis Stream;
- a local SQS-compatible queue, with the job functions run by a local runner (sweeper and relay on a one-minute timer);
- a PSP simulator (success, decline, slow 3-D Secure, no webhook);
- a mail catcher.

It uses the same Redis scripts, transactions, outbox and jobs as production.

1. Start the Compose stack. Migrations and seed data (a concert with VIP, Front Row and GA, plus a "last ticket" event) load on start.
2. Open the app, pick a mock user, reserve and pay; choose the payment outcome in the simulator.
3. **Race:** two browsers reserve the last ticket at once. One wins and the other sees "just taken". A double click returns the same hold.
4. **Rules:** decline three times, or let a hold expire. The seat greys back in on every screen.
5. **Test:** run the workspace tests. The concurrency suite must report zero double-booked tickets.
