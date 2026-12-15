# Dhoomdhaam (धूमधाम) - Global Event Ticket Booking System Architecture

> *"धूमधाम भइराछ!"* (*Dhoomdhaam vairax!*): what our professor used to say when things were in full swing. That's the feeling of a sold-out show, and the name of this platform.

> A global ticket booking platform for concerts, sports, festivals, and theatre that guarantees **no ticket is ever sold twice**, even when thousands of fans on different continents click "Buy" at the same millisecond.

| | |
|---|---|
| **Status** | Architecture blueprint v1.6 · 2026-12-14 |
| **Requirements** | [REQUIREMENTS.md](docs/requirements/REQUIREMENTS.md) |
| **Cost** | [COST.md](docs/cost/COST.md) |
| **Database** | [DATABASE-DESIGN.md](docs/database/DATABASE-DESIGN.md): data flow and schema |
| **Redis** | [REDIS-DESIGN.md](docs/redis/REDIS-DESIGN.md): holds, failover copies, and MSK-fed regional seat caches |
| **Service designs** | [api-gateway](docs/services/api-gateway.md) · [payment-service](docs/services/payment-service.md) · [worker-service](docs/services/worker-service.md) · [websocket-service](docs/services/websocket-service.md) |
| **Platform** | AWS (3 regions × 3 AZs), **one cell per region** (`us`, `eu`, `ap`) on Amazon EKS, Aurora PostgreSQL (1 write shard + 1 hybrid read DB per region with **1 provisioned + 1 Serverless v2 reader**; separate Catalog & Identity DBs), Amazon MSK (Kafka) + Debezium, ElastiCache for Redis (2-region Global Datastore per cell + regional seat-cache Redis), AWS Lambda, SQS, EventBridge Scheduler |

**Contents:** [1. Summary](#1-executive-summary--architectural-vision) · [2. Requirements](#2-how-the-architecture-meets-the-requirements) · [3. Architecture & flows](#3-high-level-architecture) · [4. Services](#4-services) · [5. Data](#5-data--double-booking) · [6. Integration](#6-integration) · [7. Security](#7-security--compliance) · [8. Reliability](#8-reliability--performance) · [9. Observability](#9-observability) · [10. CI/CD](#10-cicd--deployment) · [11. Local development](#11-local-development)

---

## 1. Executive Summary & Architectural Vision

Under mega on-sale spikes, Dhoomdhaam guarantees three things: **sell every seat exactly once, keep the line fair, and never go down.**

1. **One regional cell per event, scaled horizontally in EKS.** Each event lives in the region nearest its venue (`us`, `eu`, `ap`). Traffic spikes scale EKS pods horizontally instead of splitting regional data across multiple write databases.
2. **Fast local browsing worldwide.** Every region keeps a full, read-only copy of all global events on a **hybrid Aurora read DB (1 provisioned reader + 1 Serverless v2 reader)** fed via Amazon MSK. The provisioned reader handles cheap, warm-cache baseline traffic while Serverless v2 adjusts capacity dynamically for spikes—both behind a single Reader Endpoint.
3. **Instant holds in Redis; permanent sales in Postgres.** Clicking "Reserve" locks seats for 10 minutes via a single atomic Redis script (~2 ms) without touching the database. Postgres is only written when the fan clicks "Pay."
4. **Live seat maps in under a second.** Seat holds, sales, and releases stream globally via Amazon MSK to every region's seat-cache Redis and WebSockets, updating screens worldwide in ~100–350 ms.
5. **Non-blocking checkout with two-region durability.** "Pay" hands off verification to the payment provider in milliseconds. Once the signed webhook confirms payment, the sale commits to Postgres and waits for a 100 ms background LSN poller to verify replication to a backup region before showing "Confirmed."
6. **Automatic recovery.** Pod, AZ, and database failures recover in under a minute. A full regional outage fails over automatically to the nearest healthy region in ~6 minutes with zero lost confirmed sales.

---

## 2. How the Architecture Meets the Requirements

| Requirement | How Dhoomdhaam Handles It | See |
|---|---|---|
| **No double-booking** | One regional cell owns each event. Redis atomically grants the hold to the first arrival; Postgres re-verifies seat availability at Pay. | [§5.2](#52-preventing-double-booking) |
| **Multi-tier booking** | A cart (e.g., 2 VIP + 2 GA) is held all-or-nothing in Redis for 10 minutes and paid for in a single regional database transaction. | [§3.5](#35-key-flows) |
| **Live seat availability** | Fans load pages from their local hybrid read DB (1 provisioned + 1 Serverless v2 reader) and seat-cache Redis; WebSockets push every live seat change. | [§3.5](#35-key-flows) |
| **Unpaid tickets return** | Holds expire after 10 minutes (extended +5 min up to twice during active payment) or 3 failed attempts. Seats become bookable instantly at expiry; SQS timers clean up and broadcast availability. | [§3.5](#35-key-flows) |
| **Fair on-sales** | Per-event waiting rooms issue tamper-proof queue tokens and admit fans at a steady pace, protecting smaller events in the same region. | [§3.5](#35-key-flows) |
| **Clean, functional UI** | A single React app handles browsing, interactive seat maps, countdowns, waiting rooms, embedded checkout, and "My Bookings." | [§4](#4-services) |
| **99.99% availability** | 5% canary rollouts (Argo Rollouts) catch bad deploys early. Local failures recover in < 1 min; full regional outages fail over in ~6 min (< 4.3 min/month downtime budget). | [§3.3](#33-zones-regions-and-failover), [§8.1](#81-availability) |
| **1M DAU, 50k concurrent** | CloudFront edge caching, hybrid read DB scaling, EKS horizontal autoscaling, Redis holds, RDS Proxy, and a separate Identity DB absorb all spikes. | [§8.2](#82-scale) |
| **Fast booking (p95 < 500 ms)** | Reserve takes ~90–300 ms worldwide (no DB write). Starting payment takes ~240–450 ms; status polling stays local (~45 ms). | [§8.3](#83-latency) |
| **No confirmed sale lost** | Every sale is durable across 3 AZs and verified in a second region before confirmation. In-flight payments during an outage are reconciled with the PSP before reopening. | [§8.4](#84-backups-and-disaster-recovery) |

---

## 3. High-Level Architecture

### 3.1 Global view

```mermaid
flowchart TB
  FAN["Fans worldwide<br/>React app"]
  CF["CloudFront + AWS WAF<br/>app files, 1 s cache, routes by region"]
  GA["Global Accelerator<br/>WebSockets"]
  ARC[("Route 53 + ARC<br/>cell → active region")]
  FAN -->|"pages, queries, Reserve, Pay"| CF
  FAN <-->|"live updates"| GA
  CF -.->|"resolves cell name"| ARC

  subgraph USE["us-east-1 · Cell us"]
    USAPP["EKS horizontal pods<br/>api-gateway, payment-service, WS, worker"]
    USRD[("Cell Redis: us<br/>Failover Redis: eu<br/>+ Regional seat-cache Redis")]
    USW[("Write shard: us<br/>Failover copy: eu")]
    USR[("Read DB: 1 provisioned +<br/>1 Serverless v2 reader<br/>(all 3 shards + catalog)")]
    USAPP -->|"holds, seat streams, status"| USRD
    USAPP -->|"Pay, webhooks"| USW
    USAPP -->|"queries"| USR
  end
  subgraph EUC["eu-central-1 · Cell eu"]
    EUAPP["EKS horizontal pods<br/>api-gateway, payment-service, WS, worker"]
    EURD[("Cell Redis: eu<br/>Failover Redis: us, ap<br/>+ Regional seat-cache Redis")]
    EUW[("Write shard: eu<br/>Failover copies: us, ap")]
    EUR[("Read DB: 1 provisioned +<br/>1 Serverless v2 reader<br/>(all 3 shards + catalog)")]
    EUAPP -->|"holds, seat streams, status"| EURD
    EUAPP -->|"Pay, webhooks"| EUW
    EUAPP -->|"queries"| EUR
  end
  subgraph APS["ap-south-1 · Cell ap"]
    APAPP["EKS horizontal pods<br/>api-gateway, payment-service, WS, worker"]
    APRD[("Cell Redis: ap<br/>+ Regional seat-cache Redis")]
    APW[("Write shard: ap")]
    APR[("Read DB: 1 provisioned +<br/>1 Serverless v2 reader<br/>(all 3 shards + catalog)")]
    APAPP -->|"holds, seat streams, status"| APRD
    APAPP -->|"Pay, webhooks"| APW
    APAPP -->|"queries"| APR
  end

  MSK(["Amazon MSK (Kafka) + Debezium<br/>buffered DB CDC + global seat-stream fan-out"])
  GDS(["ElastiCache Global Datastore<br/>each cell's Redis copied to its failover region only, under 1 s"])
  CF -->|"Reserve, Pay for Concert X (cell us)<br/>from any country"| USAPP
  CF -->|"browse queries from fans in Asia"| APAPP
  GA -->|"nearest region"| APAPP
  USW <-->|"Aurora Global Database:<br/>each shard to its failover region, under 1 s"| EUW
  APW -->|"under 1 s"| EUW
  USW & EUW & APW -.->|"Debezium CDC"| MSK
  USRD & EURD & APRD -.->|"seat-stream deltas"| MSK
  MSK -.->|"replicated offsets"| USR & EUR & APR
  MSK -.->|"seat cache + WS"| USRD & EURD & APRD
  USRD & EURD & APRD -.- GDS
```

- **One cell per region:** `us` (Americas), `eu` (Europe/Africa), and `ap` (Asia/Oceania). When admins create an event via the admin panel, `api-gateway` assigns it to the cell nearest its venue.
- **Routing:** Event URLs include the cell (`/events/us/...`), so CloudFront Functions route Reserve and Pay straight to that cell's `api-gateway`. Browsing, auth, admin catalog calls, status polls, and webhooks route to the nearest region. Route 53 + ARC manage each cell's active region and **write lease**.
- **Users:** `identity-service` writes accounts to a dedicated **Identity DB** (`us-east-1`), replicated read-only to all regions for local sign-ins. Signed session tokens are verified locally in every region ([database design §3.7](docs/database/DATABASE-DESIGN.md#37-users)).

| Request | Served by | Fan in Mumbai, event in New York |
|---|---|---|
| App files, images | Nearest CloudFront edge | 10–20 ms |
| Public browse queries | Nearest edge (1 s cache), else local `api-gateway`, hybrid read DB (single Reader Endpoint), and seat-cache Redis | 10–50 ms |
| My bookings | Nearest region's `api-gateway` and read DB | 20–50 ms |
| Reserve, Pay | Event's regional cell (`api-gateway` → `payment-service`); crosses the ocean once | ≈ 300 ms |
| Payment status polls | Nearest region's `api-gateway` and regional seat-cache Redis | 20–50 ms |
| Payment webhooks | Nearest region's `api-gateway` → SQS inbox → forwarded to payment's regional cell | — |
| Live updates | Nearest region's `websocket-service`, fed via MSK | 100–350 ms |

### 3.2 Cells, write shards and read databases

Writes are **sharded by region** (1 write shard per region); **every region reads all data** via a local hybrid read database (**1 provisioned reader + 1 Serverless v2 reader** behind a single Aurora Reader Endpoint).

| Term | Meaning |
|---|---|
| **Cell** | Self-contained regional stack (`us`, `eu`, `ap`): 1 Aurora write shard, cell Redis, `api-gateway`, `payment-service`, and `worker-service`, scaled horizontally on EKS. |
| **Write shard** | A region's single Aurora PostgreSQL writer cluster. One event never spans shards. |
| **Home / Active region** | Home is nearest the venue; Active is where the cell currently runs (home or failover) and holds the ARC write lease. |
| **Read database** | 1 per region: Aurora cluster with **1 provisioned reader** (steady baseline + warm buffer cache) and **1 Serverless v2 reader** (ACU capacity adjusted dynamically with traffic), exposed via a single Reader Endpoint and fed by **Amazon MSK** (~1 s lag). |
| **Cell's Redis** | 2-region ElastiCache Global Datastore (Cluster Mode Enabled, `{event_id}` hash tags): primary in active region, 1 replica in failover region (< 1 s lag). Holds seat locks, GA pools, waiting rooms, and authoritative seat stream ([Redis design](docs/redis/REDIS-DESIGN.md)). |
| **Regional seat-cache Redis** | 1 shared cluster per region populated via **Amazon MSK**. Serves local seat-map snapshots, payment status polls, and Centrifugo WebSockets without hitting Global Datastore's 3-region limit. |
| **Failover copy** | Aurora Global Database replica in the failover region (< 1 s lag). Serves **zero app queries**; durability is checked by a 100 ms LSN poller on the active writer. |

```mermaid
flowchart LR
  subgraph USE["us-east-1 · home region of cell us"]
    W[("us writer<br/>+ 100 ms LSN poller")] -->|"same cluster, milliseconds"| R[("us AZ readers<br/>for failover")]
    DBZ["Debezium connector<br/>(1 slot, capped WAL)"]
    RU[("Read DB: 1 provisioned +<br/>1 Serverless v2 reader")]
    W -.-> DBZ
  end
  subgraph EUC["eu-central-1 · failover region of cell us"]
    C1[("us failover copy<br/>zero app queries;<br/>promoted if us-east-1 is lost")]
    RE[("Read DB: 1 provisioned +<br/>1 Serverless v2 reader")]
  end
  subgraph APS["ap-south-1"]
    RA[("Read DB: 1 provisioned +<br/>1 Serverless v2 reader")]
  end
  MSK(["Amazon MSK (Kafka)<br/>replicated CDC topics"])
  ANY["Pay and payment confirmations<br/>for a us event, from any country"] --> W
  W -->|"Aurora Global Database, under 1 s"| C1
  DBZ -.->|"CDC events"| MSK
  MSK -.->|"about 1 s"| RU & RE & RA
  BUS["Browsing in the Americas"] -->|"queries"| RU
  BEU["Browsing in Europe"] -->|"queries"| RE
  BAP["Browsing in Asia"] -->|"queries"| RA
```

| Region | Write shard (1 cell per region) | Failover copies it keeps | Read database (1 provisioned + 1 Serverless v2 reader) |
|---|---|---|---|
| us-east-1 | `us`, Catalog DB, Identity DB | `eu` | `us`, `eu`, `ap`, Catalog, public user profiles |
| eu-central-1 | `eu` | `us`, `ap`, Catalog DB, Identity DB (read at sign-in) | `us`, `eu`, `ap`, Catalog, public user profiles |
| ap-south-1 | `ap` | Read-only copies of Catalog DB and Identity DB | `us`, `eu`, `ap`, Catalog, public user profiles |

- **Buffered CDC via MSK:** Each write shard runs one Debezium connector with a strictly capped WAL (`max_slot_wal_keep_size`). Read databases consume from MSK offsets, preventing lagging readers from bloating writer disks or triggering `INITIAL SYNC` storms on failover.
- **Collision-free merging:** App-generated UUIDv7 keys ensure rows from `us`, `eu`, and `ap` never collide. Read DBs only control what fans *see*; cell Redis and the regional writer decide every hold and sale.
- **Separated Catalog & Identity DBs:** Both run as Aurora Global Databases (writer in `us-east-1`, read copies everywhere). Isolating them ensures sign-up surges never slow admin catalog operations.

| Cross-region job | Handled by |
|---|---|
| Replicate write shards, Catalog DB, Identity DB to failover | Aurora Global Database (< 1 s) |
| Merge all shards, Catalog, and profiles into regional read DBs | Debezium CDC → Amazon MSK (MirrorMaker 2) → regional sink (~1 s) |
| Replicate cell Redis holds to failover region | ElastiCache Global Datastore (2 regions/cell, < 1 s) |
| Fan out seat streams & payment status globally | Cell seat-stream relay → Amazon MSK → regional seat-cache Redis & Centrifugo |
| Route requests & WebSockets | CloudFront Functions, Route 53 + ARC, Global Accelerator |
| Cross-region private networking & secrets | AWS Cloud WAN; Secrets Manager replication |

### 3.3 Zones, regions and failover

Each region spans 3 AZs and carries enough headroom to lose one AZ without scaling. Failures are absorbed at the smallest possible blast radius:

| Failure | Recovery | Booking impact |
|---|---|---|
| Pod, node, or whole AZ | Other AZs absorb traffic; EKS/Karpenter replace capacity in ~1 min | Continues; in-flight requests retry |
| Aurora writer | AZ reader promoted; zero committed data loss | Reserve continues; Pay pauses < 30 s |
| Cell Redis primary node | AZ replica promoted in seconds; Pay's DB claim prevents double-sells | Reserve pauses a few seconds |
| All cell services | Argo Rollouts rolls back bad 5% canaries; Argo CD restores from Git | Back in ~1 min |
| Whole home region | Automated synthetic quorum fails cell over to **failover region** | Pauses ~6 min, then runs from failover region |

**Failover regions:** No region sits idle as a pure standby. Each failover region serves its own traffic while keeping warm standby pods and reserved EKS capacity for its paired region:

| Home region (cell) | Failover region | Added round trip for local fans |
|---|---|---|
| us-east-1 (`us`) | eu-central-1 | ≈ 90 ms |
| eu-central-1 (`eu`) | us-east-1 | ≈ 90 ms |
| ap-south-1 (`ap`) | eu-central-1 | ≈ 130–160 ms (drops to ~60 ms when `ap-southeast-1` launches) |

**Two-region durability (100 ms LSN poller):** A sale is confirmed to the fan only after reaching the failover copy (~0.1–0.3 s). A background poller checks `aurora_global_db_status` on the local writer every 100 ms and releases pending confirmations—putting zero query load on the failover copy. If replication stalls, durability falls back to cross-region MSK acknowledgment.

**Regional outage flow (e.g., `ap-south-1` lost):**
1. **Browsing shifts instantly:** CloudFront and Global Accelerator route fans to the nearest healthy region.
2. **Automated failover (~6 min):** After 120 s of 3/3 synthetic probe + ARC failures, ARC moves `ap`'s write lease to `eu-central-1`, promotes the failover DB and Redis copies, scales EKS pods, and updates Route 53. Confirmed sales are intact; Debezium resumes into MSK without `INITIAL SYNC` storms.
3. **Rebuild & switchback:** Once AWS restores `ap-south-1`, Terraform and Argo CD rebuild it as a failover copy. Cell `ap` moves back during a quiet window with zero data loss ([§8.4](#84-backups-and-disaster-recovery)).

### 3.4 Inside a region

```mermaid
flowchart LR
  CF["CloudFront"] --> GW["api-gateway<br/>(EKS horizontal pods:<br/>REST/tRPC, admin catalog, Reserve, Pay, webhooks)"]
  GA["Global Accelerator"] --> WS["websocket-service<br/>Centrifugo + MSK consumer"]
  GW <--> RL[("Regional Redis<br/>rate limits")]
  GW -->|"webhooks"| INB[("Webhook inbox<br/>SQS")]
  GW --> IDN["identity-service"]
  GW -->|"browse, my bookings<br/>(single Reader Endpoint)"| RDB[("Read database<br/>1 provisioned + 1 Serverless v2 reader<br/>(all 3 shards + catalog)")]
  GW -->|"snapshots, payment status"| SC[("Regional seat-cache Redis<br/>fed by MSK")]
  WS -->|"live seat updates"| SC

  subgraph CELL["Regional Cell (1 per region — scaled horizontally via EKS pods)"]
    BR[("Cell's Redis primary<br/>Cluster Mode: {event_id} hash tags<br/>holds, seat state, seat streams, waiting room")]
    PXY["RDS Proxy<br/>(connection pooling)"]
    W[("Single Aurora writer: write shard<br/>+ outbox + 100 ms LSN poller")]
    PAY["payment-service<br/>(EKS horizontal pods)"]
    WK["worker-service<br/>Lambda functions"]
    Q[("SQS<br/>hold timers, jobs")]
    PAY -->|"checkout, sale"| PXY
    PXY --> W
    PAY --> BR
    PAY -->|"jobs"| Q
    Q --> WK
    WK -->|"free unpaid seats, outbox"| PXY
    WK -->|"checks, refunds"| PAY
    WK --> BR
  end

  GW <-->|"Reserve: one script"| BR
  GW -->|"timer message"| Q
  GW -->|"Pay"| PAY
  GW -->|"events, tiers, tickets"| PXY
  GW -->|"admin catalog"| CDB[("Catalog database<br/>writer in us-east-1,<br/>read-only copy per region")]
  INB -->|"forwarded webhooks"| PAY
  SCH["EventBridge Scheduler<br/>sweeper, relay, audit"] --> WK
  PAY <--> PSP["Payment providers<br/>primary + secondary"]
  W -->|"Aurora Global Database"| FC[("Failover copy<br/>in failover region<br/>(zero app queries)")]
  W -.->|"Debezium CDC (capped WAL)"| MSK(["Amazon MSK<br/>cross-region topics"])
  BR -.->|"seat-stream relay"| MSK
  MSK -.->|"CDC sink"| RDB
  MSK -.->|"seat deltas + status"| SC
  MSK -.->|"live push"| WS
  WK --> NOT["notification-service<br/>SES, SNS"]
  BR -->|"Global Datastore (2 regions)"| RCP[("Failover copy of this cell's Redis<br/>in failover region only")]
  IDN --> IDB[("Identity database<br/>writer in us-east-1,<br/>read-only copy per region")]
```

Only **api-gateway** and **websocket-service** are public; everything else runs in private subnets.

| Tier | AWS service | Setup per region |
|---|---|---|
| **Services** | Amazon EKS | `api-gateway`, `payment-service`, `websocket-service`, `identity-service`, `notification-service`. Scaled via HPA + KEDA pre-warming + Karpenter (30% warm headroom); deployed via Argo Rollouts canaries (5% → 25% → 100%). |
| **WebSockets** | Centrifugo on EKS + NLB + Global Accelerator | Regional MSK consumer feeds Centrifugo and batches updates; scales on open connections. |
| **Write DB** | Aurora PostgreSQL + RDS Proxy | 1 write shard/region (1 writer + 2 AZ readers) fronted by RDS Proxy + 1 failover copy in failover region. |
| **Read DB** | Aurora PostgreSQL (Hybrid) | 1 read DB/region with **1 provisioned reader + 1 Serverless v2 reader** behind a single Reader Endpoint, fed by MSK CDC. Serverless v2 capacity scales with traffic and is pre-bumped before scheduled on-sales. |
| **Catalog & Identity DBs** | Aurora Global Database | Separate clusters; writers in `us-east-1`, read-only copies in `eu-central-1` (failover) and `ap-south-1`. |
| **Streaming & CDC** | Amazon MSK + Debezium | 1 Debezium connector per write shard (capped WAL) + 1 seat-stream relay per cell, replicated via MirrorMaker 2. |
| **Redis** | ElastiCache for Redis | Per cell: 2-region Global Datastore (Cluster Mode Enabled, `{event_id}` hash tags). Per region: shared seat-cache Redis (MSK-fed), rate-limit Redis, Centrifugo Redis. All multi-AZ. |
| **Background jobs** | AWS Lambda + SQS + EventBridge Scheduler | Hold timers, ticket delivery, refunds (with DLQs), sweeper, outbox relay, and audit. Active only in the region holding the write lease. |
| **Routing & Network** | CloudFront Functions, Route 53 + ARC, Cloud WAN | Path-based cell routing, active region DNS, write leases, and private cross-region links. |

### 3.5 Key flows

**Reserve and pay (happy path):**

```mermaid
sequenceDiagram
  autonumber
  participant UI as React app
  participant GW as api-gateway (EKS pods)
  participant PAY as payment-service (EKS pods)
  participant PSP as Payment provider
  participant MSK as Amazon MSK
  participant WS as websocket-service
  UI->>GW: Reserve seats (idempotency key)
  Note over GW: One Redis script in the event's region:<br/>hold every seat for 10 min, all or nothing,<br/>and append "held" to the seat stream,<br/>then a 10-min SQS timer message
  GW-->>UI: held for 10 minutes
  GW-)MSK: "held" (relayed from cell seat stream)
  MSK-)WS: fan-out to every region's seat-cache Redis + WS
  UI->>GW: Pay (idempotency key)
  GW->>PAY: forward inside the event's region
  Note over PAY: via RDS Proxy, one transaction:<br/>claim the seats, booking HELD, payment INITIATED
  PAY->>PSP: create payment
  PAY-->>UI: PROCESSING + client secret
  UI->>PSP: complete in provider SDK (3-D Secure, wallet, UPI)
  PSP->>GW: signed webhook → regional inbox → payment-service
  GW->>PAY: forward from inbox
  Note over PAY: one transaction: payment SUCCEEDED,<br/>seats SOLD, booking CONFIRMED, "send tickets" job,<br/>then wait for 100 ms LSN poller (failover copy durable)
  PAY-)MSK: "sold" + payment status (relayed from cell Redis)
  MSK-)WS: fan-out to every region
  UI->>GW: poll payment status (nearest region's seat-cache Redis)
  GW-->>UI: SUCCEEDED, show tickets
```

**Life of a seat:**

```mermaid
stateDiagram-v2
  [*] --> AVAILABLE
  AVAILABLE --> HELD: Reserve, 10 minutes, in Redis only
  HELD --> HELD: Payment extended
  HELD --> SOLD: webhook confirms payment
  HELD --> AVAILABLE: expired unpaid, or 3rd failed payment
  SOLD --> [*]
```

At Pay, the database claims the hold. If payment is still in progress at expiry, the hold may be extended by five minutes at most twice, with a new five-minute SQS timer each time.

| Flow | What happens | Full design |
|---|---|---|
| **Browse** | Served from 1 s edge cache, else local hybrid read DB (single Reader Endpoint) and seat-cache Redis. WebSocket delivers initial snapshot + live deltas. | [websocket-service](docs/services/websocket-service.md) |
| **Waiting room** | Activates per event on hot on-sales or high load. Issues signed queue tokens and throttles checkout admissions. | [api-gateway §7](docs/services/api-gateway.md#7-waiting-room) |
| **Reserve** | Rate limit → Redis identifies selected seats already held by another fan; if some requested tickets remain available, the app asks whether to continue without the held seats, otherwise it returns a conflict → atomic Redis script holds the confirmed selection for 10 min and appends "held" to the seat stream → enqueues 10-min SQS timer. | [api-gateway §4](docs/services/api-gateway.md#4-reserve-flow) |
| **Pay** | Checks idempotency & Redis hold → single Postgres transaction (via RDS Proxy) claims seats, creates `HELD` booking & `INITIATED` payment → calls PSP outside transaction → returns client secret. | [payment-service §3](docs/services/payment-service.md#3-pay-flow-started-synchronously-confirmed-asynchronously) |
| **Confirm** | `api-gateway` verifies webhook signature, queues in SQS inbox → forwarded to cell → DB marks `SOLD`/`CONFIRMED` → 100 ms LSN poller confirms failover durability → Redis/MSK fan out "sold". App polls local seat-cache Redis every 1.5–3 s (fallback PSP query after 15 s). | [payment-service §3](docs/services/payment-service.md#3-pay-flow-started-synchronously-confirmed-asynchronously) |
| **Payment fails** | Uses 1 of 3 attempts. The 3rd failure frees seats in the same transaction and publishes "freed". | [payment-service](docs/services/payment-service.md#attempts-and-freeing-seats) |
| **Hold expires** | Expired holds count as free in Redis immediately. Delayed SQS timer checks `expires_at`, cleans up Redis/DB, and publishes "freed". Each +5 min payment extension (max 2, staying under SQS's 15-min cap) enqueues a new 5-min timer; a 1-min sweeper catches anything missed. | [worker-service §3](docs/services/worker-service.md#3-hold-expiry-freeing-seats-that-were-not-paid) |
| **Late success** | Payment succeeding after expiry is marked `REQUIRES_REFUND` → auto-refunded → fan e-mailed. | [worker-service §5](docs/services/worker-service.md#5-follow-ups) |
| **New event** | Admin panel connects directly to `api-gateway` to manage venues, seat maps, events, and tiers in the Catalog DB, assign the event to its nearest region (`us`, `eu`, `ap`), and generate tickets in that region's write shard. | [DATABASE-DESIGN.md §7](docs/database/DATABASE-DESIGN.md#7-admin-building-a-seat-plan) |
| **Region failover** | Synthetic quorum fences lost region → promotes failover DB & Redis → updates Route 53 → reconciles in-flight payments → resumes in ~6 min. | [§3.3](#33-zones-regions-and-failover), [§8.4](#84-backups-and-disaster-recovery) |

---

## 4. Services

| Component | Role | Design |
|---|---|---|
| **web-app** (React, TypeScript) | Fan UI (browsing, seat maps, countdowns, waiting room, embedded PSP checkout, bookings) and Admin Panel. | — |
| **api-gateway** (Node.js, tRPC, EKS) | Single public API: auth verification, rate limits, idempotency, waiting rooms, browse queries (read DB), snapshots/status polls (seat-cache Redis), Reserve (cell Redis), Pay forwarding, webhook intake, and **all admin catalog operations** (venues, seat maps, events, tiers, ticket generation). | [api-gateway.md](docs/services/api-gateway.md) |
| **payment-service** (Node.js, EKS) | Owns checkout and PSP integration: claims seats in Postgres (via RDS Proxy), creates payments (primary/secondary PSP), confirms webhooks after 2-region LSN durability, tracks attempts. | [payment-service.md](docs/services/payment-service.md) |
| **worker-service** (Node.js, Lambda) | Background jobs via SQS & EventBridge: hold-expiry timers, sweeper, outbox relay, ticket delivery, refunds, audits, and failover reconciliation. | [worker-service.md](docs/services/worker-service.md) |
| **websocket-service** (Centrifugo + Node.js) | Consumes MSK seat streams to update regional seat-cache Redis and push live seat/hold updates to fans. | [websocket-service.md](docs/services/websocket-service.md) |
| **identity-service** (Node.js, EKS) | Sign-up, sign-in, password resets, and ES256 session tokens backed by the dedicated Identity DB, with pre-registration queueing. | [DATABASE-DESIGN.md](docs/database/DATABASE-DESIGN.md) |
| **notification-service** (Node.js, EKS) | Sends ticket and refund e-mails (SES) and SMS (SNS). | — |

**Stack:**
- **Monorepo:** Turborepo (`apps/web`, `apps/api-gateway`, `services/*`, shared `packages/*` for tRPC, Drizzle, Redis scripts, jobs).
- **Frontend:** React, TypeScript, Vite, tRPC, TanStack Query, PSP web SDKs; hosted on S3 + CloudFront.
- **Backend:** Node.js, TypeScript, Zod, mTLS, Centrifugo.
- **Data & Jobs:** Aurora PostgreSQL 18.6.2 + RDS Proxy, Debezium + Amazon MSK, ElastiCache for Redis, Lambda, SQS, EventBridge Scheduler, S3.
- **Payments:** Dual providers per market (Stripe, Adyen, Razorpay, PayPal) + local PSP simulator.

---

## 5. Data & Double-Booking

### 5.1 Where data lives

| Store | Holds |
|---|---|
| **Aurora writer** (1/region) | Source of truth for regional events, tickets, bookings (from Pay onward), payments, seat history, and outbox. Fronted by RDS Proxy; runs 1 Debezium slot (capped WAL) + 100 ms LSN poller. |
| **Failover copy** (1/shard) | Storage-level replica (< 1 s lag) in failover region. Zero app queries; promoted on regional outage. |
| **Read database** (1/region, hybrid) | All 3 shards, Catalog, and public user profiles merged from MSK (~1 s lag). Runs **1 provisioned reader + 1 Serverless v2 reader** behind a single Reader Endpoint for all browse queries. |
| **Catalog & Identity DBs** | Writers in `us-east-1`, read copies in all regions. Catalog holds venues/seat maps/performers; Identity holds users, Argon2id hashes, and refresh tokens. |
| **Cell's Redis** (1/region, 2-region GDS) | Unpaid holds, authoritative seat state/stream, GA pools, fan limits, idempotency keys, waiting rooms, payment status. |
| **Regional seat-cache Redis** (1/region) | MSK-fed global seat snapshots and payment status for local reads and Centrifugo. |
| **Amazon MSK** | Buffered CDC streams and global seat-stream/payment-status fan-out topics (7-day retention). |
| **SQS & S3** | SQS: webhook inboxes, hold timers (≤ 15 min delay), ticket/refund jobs. S3: media, 35-day backups, 7-year booking archives. |

```mermaid
erDiagram
  EVENT ||--|{ TIER : "VIP, FRONT_ROW, GA"
  TIER ||--|{ TICKET : contains
  USER ||--o{ BOOKING : "pays for"
  BOOKING |o--o{ TICKET : "one owner per ticket"
  BOOKING ||--o{ PAYMENT : "up to 3 attempts"
```

- **Consistency:** Holds and sales are **strongly consistent** (single regional Redis primary + single ACID Postgres writer + 2-region LSN confirmation). Browsing is **eventually consistent** (~1 s lag); stale screens can only trigger "just taken," never an oversell.

### 5.2 Preventing double-booking

All contention is settled inside the event's single regional cell:

| # | Layer | Where | Stops |
|---|---|---|---|
| 1 | **Single cell & ARC write lease** | Edge + ARC | Split-brain writes across regions |
| 2 | **Disabled button in flight** | React app | Accidental double clicks (UX only) |
| 3 | **Waiting room + rate limits** | Cell & regional Redis | Bots, floods, noisy-neighbor events |
| 4 | **Idempotency key** | Cell Redis + Aurora | Retries creating duplicate holds or charges |
| 5 | **One action at a time** | Cell Redis | Concurrent Reserves from the same fan |
| 6 | **Atomic seat hold (10 min)** | Cell Redis | Two fans racing for one seat; the winner holds it, and the other fan can continue without it |
| 7 | **Conditional claim at Pay** | Aurora writer | Double-sells if a Redis failover drops a hold |
| 8 | **DB unique constraints** | Aurora writer | Multiple owners per ticket, duplicate active bookings/payments |
| 9 | **1-minute audit** | `worker-service` | Repairs Redis drift from DB; pauses event & pages on-call on DB mismatch |

```mermaid
sequenceDiagram
  participant A as Alice
  participant B as Bob
  participant GW as api-gateway
  participant RD as Cell's Redis
  participant PAY as payment-service
  participant DB as Aurora writer
  par same instant
    A->>GW: reserve A12
    GW->>RD: hold A12 for Alice (one script)
    RD-->>GW: held
    GW-->>A: held for 10 minutes
  and
    B->>GW: reserve A12 + A13
    GW->>RD: check requested seat holds
    RD-->>GW: A12 held by Alice; A13 available
    GW-->>B: A12 unavailable; confirm continuing with A13
    B->>GW: reserve A13
    GW->>RD: atomically hold A13
  end
  A->>PAY: pay (through api-gateway)
  PAY->>DB: claim A12 only if still free
  DB-->>PAY: claimed, payment started
```

Losers never touch Postgres: 500 fans racing for 100 GA tickets produce exactly 100 Redis holds, and only paying fans hit the database.

---

## 6. Integration

| From → to | Style | Notes |
|---|---|---|
| App → `api-gateway` | Sync tRPC/REST (HTTPS) | Booking paths route to event's cell; browse/auth/admin route locally |
| App → `api-gateway` (status) | Polling (1.5–3 s, max 30 s) | ~2 ms read from local seat-cache Redis |
| `api-gateway` → `payment-service` | Sync internal (mTLS) | Same region; deadlines, circuit breakers, idempotency key forwarded |
| PSP → `api-gateway` → `payment-service` | Signed webhook → SQS inbox | Acked once queued; forwarded to payment's cell; deduplicated |
| Services → background work | Outbox / SQS → Lambda | 1-min sweeper + outbox relay catch gaps; all jobs idempotent |
| Seat changes → fans | Cell Redis → MSK → Centrifugo | Batched ~100 ms (200 ms under extreme load); never read from DB replication |
| Write shards → read DBs | Debezium CDC → MSK → sink | ~1 s lag; read-only to app; capped WAL on writers |

**Rules:** No request waits on a bank. Every call has a deadline, jittered retry budget (max 1 retry/service), and idempotency key. External systems (PSPs, SES, SNS, CloudFront) sit behind adapters, with primary + secondary PSPs per market.

---

## 7. Security & Compliance

| Area | Design |
|---|---|
| **Exposure** | Only CloudFront, Global Accelerator, and `api-gateway` webhook routes are public; all other tiers sit in private subnets. |
| **Identity** | `identity-service` stores Argon2id hashes in the Identity DB and issues short-lived ES256 tokens (multi-region KMS key) verified locally in every region. |
| **Webhooks** | Raw-byte signature verified at intake and in `payment-service`; replay/timestamp checks; WAF restricts routes to PSP IPs. |
| **Internal** | mTLS, strict network policies, per-pod/function IAM roles, read-only Redis users for consumers, dedicated Debezium DB user. |
| **Data** | TLS 1.3 in transit, KMS at rest, Secrets Manager replicated to failover regions (PSP keys restricted to `payment-service`). |
| **Abuse** | WAF Bot Control, CAPTCHA, Shield Advanced, 8-ticket & 1-hold limits per fan/event, bound queue tokens, pre-registration sign-up queueing. |
| **Compliance** | PCI DSS (card data stays in PSP SDKs), GDPR/CCPA/DPDP Act (erasure & residency: [database design §10](docs/database/DATABASE-DESIGN.md#10-open-questions)), SOC 2, FTC all-in pricing, BOTS Act, WCAG 2.2 AA. |

---

## 8. Reliability & Performance

### 8.1 Availability

**99.99% target** = valid Reserve, Pay, and status requests succeeding over 30 days (~4.3 min/month full-outage budget). 5% canary rollouts keep deployment blast radius tiny.

| Failure | Expected | Impact | Monthly budget used |
|---|---|---|---|
| Aurora writer failover | ≤ 2/mo | 1 region's Pay pauses < 30 s (1/3 traffic) | ≈ 10 s |
| Redis node failover | ≤ 2/mo | 1 region's Reserve pauses seconds (1/3 traffic) | ≈ 4 s |
| AZ impaired | ≤ 1/mo | In-flight retries + writer/Redis failover | ≈ 15 s |
| Bad release | ≤ 2/mo | 1 region's 5% canary until auto-rollback | ≈ 10 s |
| PSP outage | ≤ 1/mo | 1 market until secondary PSP takes over (~1 min) | ≈ 20 s |
| **Normal month** | | | **≈ 1 min** |
| Whole region lost | ≤ 1/yr | 1 region (1/3 traffic) for ~6 min automated failover | **≈ 3 min total** |

**Degradation & fallback:**
- **AZ / Writer / Redis node:** Zonal autoshift, AZ reader/replica promotion (< 30 s). Reserve stays up during DB failovers; webhooks buffer in SQS.
- **Cell Redis extended outage:** Waiting rooms pause; Reserve falls back to direct DB claims with concurrency caps.
- **Seat-cache Redis / Read DB lag:** `api-gateway` falls back to the nearest healthy region's cluster; write shards are unaffected.
- **PSP / Worker outage:** Circuit breaker switches to secondary PSP; expired holds still free instantly in Redis/DB while SQS queues wait.
- **Catalog / Identity DB writer:** Promotes `eu-central-1` copy independently; sign-ins, browsing, and sales continue uninterrupted.

### 8.2 Scale

- **Reads (10–20k/s+):** 1 s edge cache + horizontally scaled `api-gateway` pods + **1 provisioned reader + 1 Serverless v2 reader** per region (single Reader Endpoint) + regional seat-cache Redis. The Serverless v2 reader's ACU capacity adjusts dynamically with traffic and is pre-bumped 15 minutes before scheduled on-sales to avoid scaling lag.
- **EKS spikes:** HPA + KEDA cron pre-warming (15 min before scheduled drops) + 30% warm node headroom (2–5 s pod scheduling).
- **Writer protection:** Reserve runs purely in Redis (`{event_id}` hash tags). RDS Proxy caps per-pod DB connections; per-event waiting rooms cap checkout (~300–500 buyers/s).
- **Sign-ups & WebSockets:** Isolated Identity DB + rate-limited sign-up queue. 50k+ WebSockets spread across regional Centrifugo clusters with neighbor-region headroom.

### 8.3 Latency

| p95 | Near event's region | Another continent |
|---|---|---|
| **Reserve** | ≈ 90 ms | ≈ 300 ms |
| **Start payment** | ≈ 240 ms | ≈ 450 ms |
| **Payment status poll** | ≈ 45 ms | ≈ 45 ms (local seat-cache Redis) |
| **Browse queries** | 10–50 ms | 10–50 ms (edge or local hybrid read DB) |

Reserve = 1 backbone RTT + ~2 ms Redis script. Pay adds ~15 ms DB transaction + ~120 ms PSP API. Bank verification runs async in the PSP SDK. During regional failover, local fans add ~90–160 ms RTT (Reserve ≈ 180–250 ms, still < 500 ms).

### 8.4 Backups and disaster recovery

| Scenario | RPO (Data loss) | RTO (Recovery) |
|---|---|---|
| Server / AZ / Pod failure | 0 | < 30 s (pods: ~1 min) |
| Whole region lost | 0 confirmed sales; in-flight payments reconciled with PSP; last-second holds lost | ~6 min (automated) |
| Data corruption | Point-in-time restore (35-day cross-region backups), 1 shard | ~1 h |
| Cell Redis lost | Unpaid holds only; sold seats/bookings/pools rebuilt from DB | Minutes |

**Automated regional failover (drilled quarterly):**
1. **Detect (2 min):** 3/3 synthetic probes + ARC confirm 120 s outage → triggers automation & pages on-call.
2. **Fence (< 30 s):** ARC moves write lease; old region halts writes.
3. **Promote (~1 min):** Promotes failover DB & Redis; scales reserved EKS pods.
4. **Route (~1 min):** Route 53 points cell DNS to failover region.
5. **Restore (~1 min):** `worker-service` syncs Redis from DB, reconciles in-flight PSP payments, and Debezium resumes into MSK without `INITIAL SYNC` storms.
6. **Resume (seconds):** Waiting rooms ramp back up.

**Planned switchback:** Once rebuilt as a failover copy, admissions pause briefly during a quiet window while Aurora Global Database, Global Datastore, and ARC switch primary roles back home with zero data loss.

---

## 9. Observability

- **Tracing & Logs:** End-to-end OpenTelemetry (browser → services → MSK → Lambda); structured JSON logs in CloudWatch (no PII).
- **Metrics (Prometheus/Grafana):** Endpoint RED metrics, EKS/HPA, Aurora writer/RDS Proxy pools, provisioned & Serverless v2 reader CPU/ACUs, 100 ms LSN poller & failover lag, PostgreSQL WAL slot usage, MSK lag, hold/race rates, PSP success, queue backlogs, error budget.
- **Synthetics:** 3-continent canaries run browse/reserve/pay (test mode) every minute and drive the automated failover quorum.

| SLO | Target |
|---|---|
| Booking availability (§8.1) | 99.99% over 30 days |
| Reserve latency | p95 < 500 ms worldwide |
| Failover DB & Redis lag | < 1 s |
| Read DB lag (via MSK) | < 2 s |
| 2-region sale durability | p95 < 0.5 s |
| Queue backlog (inbox/outbox/jobs) | Oldest entry < 1 min |
| Hold release | ≤ 5 s of expiry (< 2 min worst case) |
| In-region / Regional failover RTO | < 1 min / < 6 min |
| **Double-sold tickets** | **0** (audit pauses sales & pages on-call) |

---

## 10. CI/CD & Deployment

```mermaid
flowchart LR
  PR["Pull request"] --> B["Lint, type-check,<br/>unit tests"]
  B --> IT["Concurrency tests<br/>real Postgres, Redis,<br/>Kafka, SQS, PSP simulator"]
  IT --> IMG["Signed images<br/>ECR, every region"]
  IMG --> STG["Staging, two regions<br/>end-to-end + failover drill"]
  STG --> PROD["Production<br/>region by region, 5% canary"]
```

- **Quality gate:** Concurrency suite tests 500-for-100 races, double clicks, Redis failovers, forged/duplicate webhooks, +5 min SQS timer extensions, and late-success refunds.
- **Delivery:** Terraform, Helm, Argo CD, and **Argo Rollouts** (`5%` → `25%` → `100%` canaries with Prometheus auto-rollback). Backward-compatible migrations hit read DBs before write shards; no deploys during major on-sales.
- **Game days:** AWS Fault Injection Service tests AZ loss, DB/Redis failovers, and MSK stalls monthly in staging and quarterly in prod, alongside quarterly regional failover drills.

---


Migrations and seed data load automatically on startup.
## 11. Local Development

### Prerequisites and environment

Install Node.js 24 or newer, pnpm 10.28.2, and Docker Compose. From the repository root, install the workspace dependencies and create the shared local environment file:

```bash
pnpm install
cp .env.example .env
```

The root `.env` supplies shared defaults to local package commands. An optional `.env` inside an app or package overrides those defaults for that service. These files are gitignored; do not commit secrets.

### Run apps locally with Docker infrastructure

To run the Node.js apps on the host while Docker provides only PostgreSQL, Redis, and Centrifugo, start the development infrastructure:

```bash
docker compose -f docker-compose-dev.yml up -d --wait
pnpm db:migrate
pnpm db:seed
pnpm dev
```

The shared `.env.example` defaults connect host-run apps to the published ports. To start the web app and API gateway individually, run each command in a separate terminal:

```bash
pnpm --filter @dhoomdhaam/web dev
pnpm --filter @dhoomdhaam/api-gateway dev
```

In local Vite development, the web app connects directly to Centrifugo over WebSocket at `ws://localhost:8000/connection/websocket`. The API gateway stays on port 4000; the Vite server does not proxy notifications.

The development and full-stack Compose files publish Redis on host port 6379. Host-run apps use `REDIS_URL=redis://localhost:6379`; do not run both Compose stacks simultaneously because they share this host port.

The web app asks for a name and stores a JWT in the browser so bookings can be restored after refresh. This is a prototype-only, name-based identity with no verification; anyone who enters the same name can access those bookings. Set `WEB_USER_JWT_SECRET_KEY` in `.env` to a random secret of at least 32 characters. Do not use this login flow for production or sensitive data.

Stop the infrastructure with `docker compose -f docker-compose-dev.yml down`.

### Full stack in Docker
Run the full stack locally (React app, `api-gateway`, Postgres, Redis, Centrifugo, local SQS, PSP simulator) with Docker Compose:

```bash
cp .env.example .env
docker compose up --build
```


The `migrate` service applies the database migrations and then seeds the demo events before the API gateway starts. Each seed runs once per database: it is recorded when it succeeds and skipped on every later start, even if its events were deleted since. To seed again, reset the data folders under `./data/`. Browse the app at http://localhost; the API gateway is on http://localhost:4000 and Centrifugo's admin UI is on http://localhost:8000.

### Admin panel

The admin panel is at http://localhost/admin/ in the full stack, and on port `ADMIN_PORT` (5000 in `.env.example`) when run with `pnpm dev`. Sign in with `ADMIN_USERNAME` and `ADMIN_PASSWORD` from the root `.env`. The defaults are:

| Setup | Username | Password |
| --- | --- | --- |
| `.env` copied from `.env.example` (both setups above) | `admin` | `replace-with-a-long-static-password` |
| Full stack in Docker with no `.env` | `admin` | `dhoomdhaam-local-admin-password` |

The password must be at least 12 characters

