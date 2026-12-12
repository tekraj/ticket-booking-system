# Dhoomdhaam (धूमधाम) — Global Event Ticket Booking System Architecture

> *"धूमधाम भइराछ!"* (*Dhoomdhaam vairax!*): what our professor used to say when things were in full swing. That's the feeling of a sold-out show, and the name of this platform.

> A global ticket booking platform for events of every kind (concerts, sports, festivals, theatre) that guarantees **no ticket is ever sold twice**, even when thousands of fans on different continents click "Buy" at the same moment.

| | |
|---|---|
| **Status** | Architecture blueprint v4.0 · 2026-12-12 |
| **Requirements** | [REQUIREMENTS.md](docs/requirements/REQUIREMENTS.md) |
| **Service designs** | [api-gateway](docs/services/api-gateway.md) · [payment-service](docs/services/payment-service.md) · [worker-service](docs/services/worker-service.md) · [websocket-service](docs/services/websocket-service.md) |
| **Platform** | AWS, several regions × 3 Availability Zones (AZs), Amazon EKS, Aurora PostgreSQL, ElastiCache for Redis, Temporal |

**Contents:** [1. Summary](#1-executive-summary--architectural-vision) · [2. Requirements](#2-how-the-architecture-meets-the-requirements) · [3. Architecture & flows](#3-high-level-architecture) · [4. Services](#4-services) · [5. Data](#5-data--double-booking) · [6. Integration](#6-integration) · [7. Security](#7-security--compliance) · [8. Reliability](#8-reliability--performance) · [9. Observability](#9-observability) · [10. CI/CD](#10-cicd--deployment) · [11. Trade-offs](#11-trade-offs--local-development)

---

## 1. Executive Summary & Architectural Vision

A hot on-sale brings tens of thousands of fans from every continent in the same second, all competing for a few thousand seats. Dhoomdhaam must sell each ticket **exactly once**, keep the on-sale **fair**, and **stay up**. Six ideas make that work:

1. **One home region per event.** An event's tickets live in one regional Aurora database, usually the one nearest the venue. Every Reserve and Pay for that event, from any country, is decided there.
2. **Reads stay local, writes go home.** Every region keeps a read-only copy of every event, so fans browse from the nearest region.
3. **Redis is fast, the database is final.** A Redis seat lock settles a race in about a millisecond; one Aurora transaction confirms every claim.
4. **Payments start synchronously and are confirmed asynchronously.** Pay returns in a few hundred milliseconds, the payment provider's signed webhook confirms it, and the app polls a status kept in Redis. No request waits for the bank.
5. **Background work in one place.** Jobs are written to an outbox in the same transaction as the change that needs them, and run on Temporal by one worker-service.
6. **A live seat map everywhere.** Each change is published once and pushed over WebSockets from every region, typically within 100–250 ms.

---

## 2. How the Architecture Meets the Requirements

| Requirement | How Dhoomdhaam meets it | See |
|---|---|---|
| **No double-booking** | One home region per event → Redis seat lock → conditional claim in a single Aurora writer. Idempotency keys and database constraints stop the same fan booking twice | [§5.2](#52-preventing-double-booking) |
| **Book several tiers at once** | Reserve locks all chosen seats across tiers, all or nothing, and holds them for 10 minutes | [§3.3](#33-key-flows) |
| **Available tickets and per-tier counts** | Read from the nearest region's Aurora readers, then kept live over WebSockets | [§3.3](#33-key-flows) |
| **Unpaid tickets return to sale** | Freed after 10 minutes (13 if a payment is processing) or after the third failed payment | [§3.3](#33-key-flows) |
| **Fair on-sales** | One waiting room per event, a random place for early arrivals, about 300 admissions per second with signed tokens | [§3.3](#33-key-flows) |
| **Clean, functional UI** | One React app: event page, live seat map, seat and tier picker, hold countdown, provider checkout, waiting room, my bookings | [§4](#4-services) |
| **99.99% availability** | Three AZs per region with failover in seconds; a failed region's events move to a standby region in minutes | [§8.1](#81-availability) |
| **1M daily users, 50k concurrent** | Readers and stateless pods scale out in every region; the waiting room protects the writers | [§8.2](#82-scale) |
| **Booking p95 < 500 ms** | One round trip to the home region: Reserve ≈ 110–320 ms, Pay ≈ 230–440 ms | [§8.3](#83-latency) |
| **No confirmed sale lost** | Every commit is stored in three AZs; after a region loss, sales reopen only once bookings match the payment provider's records | [§8.4](#84-backups-and-disaster-recovery) |

---

## 3. High-Level Architecture

### 3.1 Global view

```mermaid
flowchart TB
  FAN["Fans worldwide<br/>React app"]
  CF["CloudFront + AWS WAF<br/>app files, edge routing"]
  GA["Global Accelerator<br/>WebSockets"]
  DIR[("Routing directory<br/>event → home region")]
  FAN -->|"pages, queries, Reserve, Pay"| CF
  FAN <-->|"live updates"| GA
  CF -.->|"looks up"| DIR

  subgraph USE["us-east-1 · home of Concert X"]
    USAPP["EKS services"]
    USDB[("Aurora writer + readers")]
    USAPP --> USDB
  end
  subgraph EUC["eu-central-1"]
    EUAPP["EKS services"]
    EUDB[("Aurora read-only copy")]
    EUAPP --> EUDB
  end
  subgraph APS["ap-south-1"]
    APAPP["EKS services"]
    APDB[("Aurora read-only copy")]
    APAPP --> APDB
  end

  CF -->|"Reserve, Pay for Concert X<br/>from any country"| USAPP
  CF -->|"queries from fans in Asia"| APAPP
  GA -->|"nearest region"| APAPP
  USDB -->|"Global Database, under 1 s"| EUDB
  USDB -->|"under 1 s"| APDB
  USAPP -->|"seat changes, Redis pub/sub"| EUAPP
  USAPP -->|"seat changes"| APAPP
```

- **Home region.** catalog-service places each event in the region nearest its venue: the Americas in us-east-1, Europe and Africa in eu-central-1, Asia and Oceania in ap-south-1. Only that region's Aurora writer can change the event's tickets. Every home region has a standby region.
- **Read-only copies.** Aurora Global Database copies every home cluster to every other region, under a second behind.
- **Routing directory.** A DynamoDB global table maps each event to its home region. It is pushed to CloudFront KeyValueStore, so the edge routes each request without a database call. A region refuses writes for events it doesn't own.

| Request | Served by | Fan in Mumbai, event in New York |
|---|---|---|
| App files, images | Nearest CloudFront edge | 10–20 ms |
| Queries: event page, seat map, counts, my bookings | Nearest region's api-gateway and Aurora readers | 20–50 ms |
| Reserve, Pay, payment status | Event's home region; the whole request crosses the ocean once | ≈ 320 ms |
| Payment provider webhooks | Any region's gateway, forwarded to the home region | — |
| Live updates | Nearest region's websocket-service | 100–250 ms after the change |

### 3.2 Inside a region

```mermaid
flowchart LR
  CF["CloudFront"] --> GW["api-gateway<br/>tRPC + webhook routes"]
  GA["Global Accelerator"] --> WS["websocket-service<br/>Go"]
  GW <--> R[("Redis, multi-AZ<br/>locks, idempotency, rate limits,<br/>waiting room, payment status, pub/sub")]
  GW -->|"queries"| RD[("Aurora readers")]
  GW -->|"holds"| W[("Aurora writer<br/>+ outbox")]
  GW -->|"Pay, webhooks"| PAY["payment-service"]
  GW --> CAT["catalog-service"]
  PAY <--> PSP["Payment provider"]
  PAY --> W
  PAY --> R
  WK["worker-service"] -->|"outbox, free unpaid seats"| W
  WK <--> T["Temporal"]
  WK -->|"checks, refunds"| PAY
  WK --> NOT["notification-service<br/>SES, SNS"]
  WK --> R
  CAT --> W
  R -->|"pub/sub"| WS
```

Only the **api-gateway** and the **websocket-service** are public. Everything else sits in private subnets.

| Tier | AWS service | Setup in every region |
|---|---|---|
| Services | Amazon EKS | ≥ 3 pods per service over 3 AZs; Horizontal Pod Autoscaler and Karpenter |
| WebSockets | EKS + Network Load Balancer + Global Accelerator | Scaled on open connections |
| Database | Aurora PostgreSQL Global Database + RDS Proxy | Home cluster: 1 writer + 3 readers. Copy of each other region: 2 readers. Readers auto-scale |
| Redis | ElastiCache for Redis | Multi-AZ, a replica per shard, failover in seconds |
| Background jobs | Temporal (Cloud or self-hosted) | Multi-AZ; history replicated to the standby region |
| Routing | DynamoDB global table + CloudFront KeyValueStore | Every region and every edge |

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
  Note over GW: Redis lock → one Aurora transaction:<br/>hold for 10 min + hold-expiry job
  GW-->>UI: held for 10 minutes
  GW-)WS: "held" (Redis pub/sub)
  UI->>GW: Pay (idempotency key)
  GW->>PAY: forward
  PAY->>PSP: create payment
  PAY-->>UI: PROCESSING + client secret (hold +3 min)
  UI->>PSP: complete in provider SDK (3-D Secure, wallet, UPI)
  PSP->>PAY: signed webhook (via gateway)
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
  HELD --> HELD: payment processing, +3 minutes
  HELD --> SOLD: webhook confirms payment
  HELD --> AVAILABLE: expired unpaid, or 3rd failed payment
  SOLD --> [*]
```

**Every flow at a glance:**

| Flow | What happens | Full design |
|---|---|---|
| **Browse** | Queries go to the nearest region's Aurora readers (no cache). The app opens one WebSocket to the nearest region and gets a snapshot of held and sold seats, then only the seats that change | [websocket-service](docs/services/websocket-service.md) |
| **Waiting room** | For a hot on-sale, fans queue in the event's home region, with a random place for early arrivals. About 300 per second are admitted with a signed token, which Reserve requires | [api-gateway §7](docs/services/api-gateway.md#7-waiting-room) |
| **Reserve** | The button is disabled while the request runs. Rate limit and idempotency check → Redis locks the seats as *processing* (1 min) → one transaction claims them only if still free, holds them for 10 min and adds the hold-expiry job → the lock becomes the 10-min hold lock → "held" is published | [api-gateway §4](docs/services/api-gateway.md#4-reserve-flow) |
| **Pay** | Repeat check on the idempotency key → payment `INITIATED` → created at the provider, outside any transaction → `PROCESSING`, hold +3 min → client secret returned. The fan completes the payment in the provider's SDK | [payment-service §3](docs/services/payment-service.md#3-pay-flow-started-synchronously-confirmed-asynchronously) |
| **Confirm** | The signed webhook is verified and recorded once → one transaction: payment `SUCCEEDED`, seats `SOLD`, booking, "send tickets" job → status written to Redis, "sold" published. The app polls every 1.5–3 s; if no webhook arrives within 15 s, payment-service asks the provider | [payment-service §3](docs/services/payment-service.md#3-pay-flow-started-synchronously-confirmed-asynchronously) |
| **Payment fails** | Each failure uses one of 3 attempts. The third frees the seats in the same transaction → "freed" is published → the fan starts again | [payment-service](docs/services/payment-service.md#attempts-and-freeing-seats) |
| **Hold expires** | The worker-service's job wakes at expiry. Sold → done. Payment still processing → ask the provider. Unpaid → free in the database, then delete the Redis lock, then publish "freed" | [worker-service §3](docs/services/worker-service.md#3-hold-expiry-freeing-seats-that-were-not-paid) |
| **Late success** | A payment that succeeds after its hold was freed → `REQUIRES_REFUND` → refund job → `REFUNDED`, and the fan is e-mailed | [worker-service §4](docs/services/worker-service.md#4-follow-ups) |
| **New event** | An organizer creates it → catalog-service places it in its home region and adds it to the routing directory | — |
| **Region failover** | Stop writes → promote the standby copy → re-route → reconcile with the provider → resume | [§8.4](#84-backups-and-disaster-recovery) |

---

## 4. Services

| Component | Role | Design |
|---|---|---|
| **web-app** (React, TypeScript) | Event page, live seat map, picker, hold countdown, checkout in the provider's components, waiting room, my bookings | — |
| **api-gateway** (Node.js, tRPC) | The only public API: auth, rate limits, idempotency, waiting room, every query. Takes holds itself, forwards payments and webhooks, and answers payment status from Redis | [api-gateway.md](docs/services/api-gateway.md) |
| **payment-service** (Node.js) | Owns payments: starts them, confirms them from webhooks, counts attempts. The only service that talks to the provider | [payment-service.md](docs/services/payment-service.md) |
| **worker-service** (Node.js, Temporal) | All background work: outbox relay, hold expiry, tickets, refunds, audits. The only service with Temporal code | [worker-service.md](docs/services/worker-service.md) |
| **websocket-service** (Go) | Pushes seat changes to fans from the nearest region; changes no data | [websocket-service.md](docs/services/websocket-service.md) |
| **catalog-service** (Node.js) | Events, venues, tiers and prices; chooses each event's home region | — |
| **notification-service** (Node.js) | Ticket and refund messages through Amazon SES (e-mail) and Amazon SNS (SMS) | — |

**Stack:**
- **Monorepo:** Turborepo with `apps/web`, `apps/api-gateway`, `services/*` and shared `packages/*` (tRPC types, Redis scripts, seat changes, job definitions).
- **Frontend:** React, TypeScript, Vite, tRPC and TanStack Query, the provider's web SDK; served from S3 through CloudFront.
- **Backend:** Node.js and TypeScript, with Zod validation and mTLS between services; Go for WebSockets.
- **Data and jobs:** Aurora PostgreSQL with RDS Proxy, ElastiCache for Redis, Temporal, DynamoDB, S3.
- **Payments:** Stripe, Adyen, Razorpay or PayPal through API, SDK and signed webhooks; a PSP simulator in development.

---

## 5. Data & Double-Booking

### 5.1 Where data lives

| Store | Holds |
|---|---|
| **Aurora writer** (home cluster) | Tickets, holds, bookings, payments, outbox, catalog: the source of truth |
| **Aurora readers** (every region) | Every query. There is no read cache |
| **Redis** (per region, multi-AZ) | Idempotency keys, rate limits, seat locks and GA pools, waiting room, sessions, pub/sub. Never a copy of database data, except the status of payments in progress, for polling (Aurora is its fallback) |
| **Temporal** | Running jobs and their timers |
| **DynamoDB + CloudFront KeyValueStore** | Routing directory |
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

- **Consistency.** Sales are strongly consistent: one writer per event, ACID, commits stored in three AZs. What fans *see* is eventually consistent: copies are under a second behind and screens update live. A stale screen can lead to "just taken", never to an oversell.
- **Retention.** Idempotency keys 24 h; seat locks expire with their hold; bookings and payments 7 years (archived to S3); backups 35 days.

### 5.2 Preventing double-booking

Three ways a ticket could be sold twice, all settled in the event's home region:
- **The same fan twice** (double click, retry, refresh): disabled button, idempotency key, unique constraints.
- **Two fans, same seat:** a Redis seat lock picks one winner in about a millisecond; the database confirms.
- **Two fans, two continents:** both requests reach the same home region, so it is the same race as above.

| # | Layer | Where | Stops |
|---|---|---|---|
| 1 | **One home region** | Edge + gateway | Two regions deciding the same ticket |
| 2 | **Button disabled in flight** | React app | Accidental double clicks (UX only, never trusted) |
| 3 | **Waiting room + rate limits** | Redis | Floods and bots |
| 4 | **Idempotency key** | Redis + Aurora | Retries creating a second hold or charge |
| 5 | **One action at a time** | Redis | A second Reserve from the same fan with a different key |
| 6 | **Seat lock** (1 min processing → 10 min hold) | Redis | Two fans for one seat: the first lock wins, the other gets "just taken" with alternatives |
| 7 | **Conditional claim** | Aurora writer | A seat claimed only if still free, so a lock lost in a Redis failover is harmless |
| 8 | **Constraints** | Aurora writer | One owner per ticket, one active hold per fan per event, unique idempotency keys |
| 9 | **Audit every minute** | worker-service | Any drift between Redis and the database; a mismatch pauses sales and pages on-call |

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

Losers never reach the database, so 500 fans racing for 100 GA tickets produce exactly 100 holds. A fan in Mumbai and one in New York clicking the same seat are decided by arrival order at the home region. Mumbai's read-only copy only affects what that fan *sees*, never who wins. Payments are protected the same way: the same key returns the same payment, the provider gets our payment id as its own idempotency key, and a hold is never freed while its payment is processing.

---

## 6. Integration

| From → to | Style | Notes |
|---|---|---|
| App → api-gateway | Synchronous tRPC over HTTPS | One round trip per action |
| App → api-gateway: payment status | Polling every 1.5–3 s, up to 30 s | Read from Redis in ~2 ms |
| api-gateway → payment-service, catalog-service | Synchronous internal call, mTLS | Deadlines, circuit breakers, idempotency key passed through |
| Payment provider → payment-service | Asynchronous signed webhook, via the gateway | Retried by the provider; each event recorded once |
| Any service → background work | Transactional outbox → worker-service → Temporal | Committed with the change; runs once, retried until done |
| Seat changes → fans | Redis pub/sub → WebSocket | Published once in the home region, pushed from every region |

**Rules.** Only the api-gateway and the websocket-service are public. No request waits for a bank. Background work goes only through the outbox. Every call has a deadline, and every action is idempotent, so retries are always safe.

**External systems.** Payment provider (API, SDK, webhooks), Amazon SES and SNS (e-mail, SMS) and CloudFront (static app). Each sits behind an adapter so it can be swapped.

---

## 7. Security & Compliance

| Area | Design |
|---|---|
| **Exposure** | Browsers reach only CloudFront, Global Accelerator and the provider's own components; providers reach only the webhook routes. Everything else is private |
| **Identity** | OIDC sign-in (Cognito, PKCE), short-lived JWTs checked in any region; roles plus ownership checks |
| **Webhooks** | Signature checked on the raw bytes, old or repeated events rejected, amount and hold matched; WAF limits the routes to provider IP ranges |
| **Service to service** | mTLS, network policies (payment-service accepts calls only from the gateway and the worker-service), an IAM role per pod, a subscribe-only Redis user across regions |
| **Data** | TLS 1.3 in transit, KMS encryption at rest, secrets in AWS Secrets Manager (provider keys held only by payment-service), pseudonymous ids, personal data encrypted |
| **Abuse** | WAF Bot Control and CAPTCHA, Shield Advanced, per-user limits, 8 tickets and one active hold per fan per event, admission tokens bound to user and event |
| **Compliance** | PCI DSS: card data goes straight to the provider and never touches Dhoomdhaam. Also GDPR/CCPA, SOC 2 controls, all-in pricing (FTC), BOTS Act and WCAG 2.2 AA |

---

## 8. Reliability & Performance

### 8.1 Availability

99.99% allows about 4 minutes of downtime a month. Inside a region, nothing has a single point of failure and recovery takes seconds. A whole-region loss is handled by a standby region within minutes.

| If this fails | What happens | Fan impact |
|---|---|---|
| A pod, node or AZ | Pods in 3 AZs; EKS reschedules them; calls are retried with the same key | None |
| Aurora writer | A reader in another AZ is promoted in ~30 s; no committed data is lost | Writes pause ~30 s |
| Redis primary | A replica is promoted in seconds; lost locks are caught by the database claim and repaired by the audit. If Redis stays down, the database alone takes over | Slower reserves briefly |
| Payment provider | Circuit breaker opens; holds stay valid | "Try again shortly" |
| Late webhook | The provider retries; payment-service asks the provider after 15 s | Longer "confirming" |
| worker-service or Temporal | Jobs wait in the outbox. Seats still return on time, because expired holds count as free and Redis locks expire on their own | Late e-mails and "freed" messages |
| websocket-service | Devices reconnect to another pod or region and get a snapshot | Updates pause 1–2 s |
| **A whole region** | Browsing moves to the next region at once; its events fail over to their standby (§8.4) | Booking for those events pauses ~10–15 min |

### 8.2 Scale

- **Reads (10–20k/s):** served in each fan's region; Aurora Auto Scaling adds readers (up to 15 per cluster).
- **Writes:** the waiting room admits ~300 buyers/s per hot event, and only lock winners reach the writer, well within one Aurora writer. Events in different regions write in parallel.
- **Payments:** no open connection per payment; a poll is a 2 ms Redis read.
- **50k WebSockets:** spread over Go pods in every region, with spare room for a neighbor region's fans.
- **Spikes:** capacity is raised before every scheduled on-sale. Under extreme load, history and analytics are shed first; holds, payments and webhooks are never shed.

### 8.3 Latency

| p95 | Fan near the home region | Fan on another continent |
|---|---|---|
| **Reserve** | ≈ 110 ms | ≈ 320 ms |
| **Start payment** | ≈ 230 ms | ≈ 440 ms |
| **Payment status poll** | ≈ 45 ms | ≈ 250 ms |
| **Queries** | 20–50 ms | 20–50 ms (own region) |

Reserve is one backbone round trip (40–245 ms), plus Redis (5 ms), one transaction (15 ms) and publishing (10 ms). Pay adds the provider's API (~120 ms). The bank's checks happen in the provider's SDK, outside any request.

### 8.4 Backups and disaster recovery

| Scenario | Data loss (RPO) | Recovery (RTO) |
|---|---|---|
| Server or AZ failure | 0 | ~30 s |
| Region lost | Last second, restored from provider records before sales reopen | ~10–15 min |
| Bad change or corruption | Point-in-time restore (35 days, copied to a second region) | ~1 h |
| Redis cluster lost | Nothing needed: locks are rebuilt from the database | Minutes |

**Region failover** (Amazon Application Recovery Controller, rehearsed regularly):
1. Stop writes for the region's events.
2. Promote the standby region's Aurora copy and fence off the old writer.
3. Point the routing directory at the standby region.
4. Reconcile every payment the provider confirmed with a booking.
5. The standby's worker-service picks up the outbox and running jobs, and sales resume.

---

## 9. Observability

- **Tracing:** OpenTelemetry from the browser through every service, webhook and job, across regions.
- **Metrics** (Managed Prometheus and Grafana): rate, errors and duration per endpoint; Aurora and Redis saturation; cross-region copy lag; holds per second, lost races, conversion; payment success and webhook delay; outbox backlog; change-to-screen latency.
- **Logs:** structured JSON in CloudWatch, with trace id and no personal data.
- **Synthetics:** canaries on three continents browse, reserve and pay (test mode) every minute.

| SLO | Target |
|---|---|
| Booking availability | 99.99% over 30 days |
| Reserve latency | p95 < 500 ms from every continent |
| Cross-region copy lag | < 1 s |
| Outbox backlog | Oldest entry < 1 min |
| **Double-sold tickets** | **0**: the audit pauses sales and pages on-call |

---

## 10. CI/CD & Deployment

```mermaid
flowchart LR
  PR["Pull request"] --> B["Lint, type-check,<br/>unit tests"]
  B --> IT["Concurrency tests<br/>real Postgres, Redis,<br/>Temporal, PSP simulator"]
  IT --> IMG["Signed images<br/>ECR, every region"]
  IMG --> STG["Staging, two regions<br/>end-to-end + failover drill"]
  STG --> PROD["Production<br/>region by region, canary"]
```

- **Quality gate:** the concurrency suite runs two fans for one seat, 500 fans for 100 tickets, double clicks on Reserve and Pay, a Redis failover, early, late, duplicate and forged webhooks, expiry during payment, and a refunded late success.
- **Infrastructure:** Terraform for AWS, Helm for services, Argo CD for GitOps deploys to every regional cluster.
- **Releases:** one region at a time, canary with automatic rollback, versioned workflows, backward-compatible database changes, no deploys during major on-sales.
- **Environments:** dev (Docker Compose), staging (two regions) and prod, each in its own AWS account.

---

## 11. Trade-offs & Local Development

### 11.1 Key decisions

| Decision | Gain | Cost |
|---|---|---|
| One home region per event | One decider per ticket, worldwide | A distant fan's Reserve crosses the ocean once |
| Aurora Global Database | Managed failover, 3-AZ storage, sub-second copies | Async copies: a region loss needs reconciliation |
| Read from local readers, no cache | No stale cache to manage | Readers sized for peak reads |
| Holds taken in the api-gateway | No extra hop or queue on Reserve | The gateway carries the hold logic |
| Redis lock + database claim | Races settled in ~1 ms; correct even if Redis loses a lock | Two systems kept in step by the audit |
| Sync payment start, async webhook confirm | No connection waits on the bank; works for 3-D Secure, wallets, UPI | The app polls; late webhooks need a provider check |
| Payment status in Redis | Polls never reach the database | The one database value copied to Redis |
| Outbox + one worker-service on Temporal | Jobs never lost; background code in one place; durable timers | One more service and cluster to run |
| 10-min hold, +3-min grace, 3 attempts | Time to pay; a slow bank never loses the seat | Unpaid seats are off sale for up to 13 minutes |
| Redis pub/sub + Go WebSockets per region | 100–250 ms worldwide, a few bytes per change | Gaps healed by sequence numbers and snapshots |

**Main risks:** a region outage (standby regions, rehearsed failover), one writer's limit in a huge on-sale (scale up and admission control), a failing provider (circuit breakers, grace period, refunds), bots (WAF, CAPTCHA, limits) and cost (scale down outside on-sales).

### 11.2 Local development environment

Docker Compose runs the whole system on one machine as a single home region:
- the React app and all services;
- PostgreSQL (a writer plus a read replica);
- Redis;
- a Temporal dev server;
- a PSP simulator (success, decline, slow 3-D Secure, no webhook);
- a mail catcher.

It uses the same Redis scripts, transactions, outbox and jobs as production.

1. Start the Compose stack. Migrations and seed data (a concert with VIP, Front Row and GA, plus a "last ticket" event) load on start.
2. Open the app, pick a mock user, reserve and pay; choose the payment outcome in the simulator.
3. **Race:** two browsers reserve the last ticket at once. One wins and the other sees "just taken". A double click returns the same hold.
4. **Rules:** decline three times, or let a hold expire. The seat greys back in on every screen.
5. **Test:** run the workspace tests. The concurrency suite must report zero double-booked tickets.
