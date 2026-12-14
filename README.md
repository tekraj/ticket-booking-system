# Dhoomdhaam (धूमधाम) — Global Event Ticket Booking System Architecture

> *"धूमधाम भइराछ!"* (*Dhoomdhaam vairax!*): what our professor used to say when things were in full swing. That's the feeling of a sold-out show, and the name of this platform.

> A global ticket booking platform for events of every kind (concerts, sports, festivals, theatre) that guarantees **no ticket is ever sold twice**, even when thousands of fans on different continents click "Buy" at the same moment.

| | |
|---|---|
| **Status** | Architecture blueprint v1.4 · 2026-12-14 |
| **Requirements** | [REQUIREMENTS.md](docs/requirements/REQUIREMENTS.md) |
| **Cost** | [COST.md](docs/cost/COST.md) |
| **Database** | [DATABASE-DESIGN.md](docs/database/DATABASE-DESIGN.md): data flow and schema |
| **Redis** | [REDIS-DESIGN.md](docs/redis/REDIS-DESIGN.md): holds, seat streams and their copies in every region |
| **Service designs** | [api-gateway](docs/services/api-gateway.md) · [payment-service](docs/services/payment-service.md) · [worker-service](docs/services/worker-service.md) · [websocket-service](docs/services/websocket-service.md) |
| **Platform** | AWS, three regions × 3 Availability Zones (AZs), cells inside each region, Amazon EKS, Aurora PostgreSQL (a write shard per cell, a read database per region), ElastiCache for Redis (a Global Datastore per cell), AWS Lambda with SQS and EventBridge Scheduler |

**Contents:** [1. Summary](#1-executive-summary--architectural-vision) · [2. Requirements](#2-how-the-architecture-meets-the-requirements) · [3. Architecture & flows](#3-high-level-architecture) · [4. Services](#4-services) · [5. Data](#5-data--double-booking) · [6. Integration](#6-integration) · [7. Security](#7-security--compliance) · [8. Reliability](#8-reliability--performance) · [9. Observability](#9-observability) · [10. CI/CD](#10-cicd--deployment) · [11. Trade-offs](#11-trade-offs--local-development)

---

## 1. Executive Summary & Architectural Vision

A hot on-sale brings tens of thousands of fans from every continent in the same second, all competing for a few thousand seats. Dhoomdhaam must sell each ticket **exactly once**, keep the on-sale **fair**, and **stay up**. Seven ideas make that work:

1. **Booking runs in independent cells.** In AWS's cell-based architecture, a cell is a self-contained, independently scaled copy of an application stack that limits how far a failure spreads. Each Dhoomdhaam cell is a copy of the booking back end (its own database, Redis, payment-service and job functions) that sells the tickets for the events (concerts, matches, shows) assigned to it. Each region runs several, near the venues they serve. Every hold and every sale for an event, from any country, is decided in its cell: holds by its Redis, sales by its single database writer.
2. **Failures stay inside one cell.** A database failover, a Redis failure or a bad release touches only that cell's events, never the whole region.
3. **Writes are sharded by event location; every region reads everything.** Each cell's database is the write shard for its own events and holds nothing else, so it stays small and one on-sale never slows another. An event never spans shards, so a cart across tiers is one local transaction. Each region has one read database that merges every shard, kept about a second behind by PostgreSQL logical replication, so fans browse every event from the nearest region.
4. **Holds live in Redis; sales are final in the database, in two regions.** Reserve is one Redis script in the event's cell: the first click wins in about 2 ms, with no database write, and a later click gets "just taken" with nearby free seats. The database is written when the fan pays: one transaction claims the seats, and a sale is confirmed to the fan only once it is also stored in the cell's copy in another region.
5. **Payments start synchronously and are confirmed asynchronously.** Pay returns in a few hundred milliseconds, the payment provider's signed webhook confirms it, and the app polls a status kept in Redis. No request waits for the bank.
6. **Recover in the region first, then in the nearest region.** Each cell is active in one region at a time, spread over 3 AZs. If it loses a server, an AZ, its database writer or Redis primary, or even all of its services, it recovers inside that region in under a minute. If the whole region is lost, its cells move to the nearest region already running Dhoomdhaam, which holds a copy of their data and reserved capacity. The move is a switch, not a rebuild: booking resumes in about 6 minutes with every confirmed sale intact, and almost every hold too, because each cell's Redis is copied there as well: only holds taken in the last second are lost, and those fans pick again. The cells move back once their home region is rebuilt.
7. **A live seat map everywhere.** The step that changes a seat also appends the change to the event's seat stream in Redis; it is never read back from database replication. Redis copies the stream to every region, where it is pushed over WebSockets, typically within 100–350 ms.

---

## 2. How the Architecture Meets the Requirements

| Requirement | How Dhoomdhaam meets it | See |
|---|---|---|
| **No double-booking** | One cell per event, written only by the region holding its write lease → one Redis script in that cell holds the seats, so the first click wins and every later one gets "just taken" → a conditional claim in the cell's Aurora writer when the fan pays. Idempotency keys and database constraints stop the same fan booking twice | [§5.2](#52-preventing-double-booking) |
| **Book several tiers at once** | Reserve holds all chosen seats across tiers, all or nothing, for 10 minutes; Pay claims them in one database transaction, since an event never spans shards | [§3.5](#35-key-flows) |
| **Available tickets and per-tier counts** | Read in the nearest region: its read database holds every event, and its copy of the event's cell's Redis every live hold; then kept live over WebSockets | [§3.5](#35-key-flows) |
| **Unpaid tickets return to sale** | Free again when the hold runs out, 10 minutes after Reserve (extended by 5 minutes, at most twice, while a payment is processing), or after the third failed payment. A hold the fan never paid for expires by itself in Redis at that second; one whose payment failed is freed by a timer within seconds; a sweeper catches anything missed within a minute | [§3.5](#35-key-flows) |
| **Fair on-sales** | One waiting room per event; each fan's place is a signed token, so the order survives any failure. Admissions follow the cell's health | [§3.5](#35-key-flows) |
| **Clean, functional UI** | One React app: event page, live seat map, seat and tier picker, hold countdown, provider checkout, waiting room, my bookings | [§4](#4-services) |
| **99.99% availability** | Cells limit any failure to a small share of bookings. A cell recovers inside its region in under a minute from the loss of a server, an AZ, its writer or its services, and Reserve doesn't use the database, so a writer failover pauses only payments. A lost region's cells move to the nearest region running Dhoomdhaam in about 6 minutes. A downtime budget per failure keeps the total under 4.3 minutes a month | [§3.3](#33-zones-regions-and-failover), [§8.1](#81-availability) |
| **1M daily users, 50k concurrent** | Edge cache, read databases and stateless pods scale out in every region; Reserve is one Redis call, and the waiting room protects each cell's writer | [§8.2](#82-scale) |
| **Booking p95 < 500 ms** | One round trip to the event's cell: Reserve ≈ 90–300 ms, Pay ≈ 240–450 ms | [§8.3](#83-latency) |
| **No confirmed sale lost** | Every commit is stored in three AZs, and a sale is confirmed to the fan only once it is also stored in another region. Payments still in flight when a region is lost are restored from the provider's records before sales reopen; a hold taken in the last second before a failure may be lost, and its fan picks again | [§8.4](#84-backups-and-disaster-recovery) |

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

  subgraph USE["us-east-1 · home of cells us-1, us-2"]
    USAPP["EKS services"]
    USRD[("Redis: us-1, us-2<br/>copies of every other cell's Redis")]
    USW[("Write shards: us-1, us-2<br/>Failover copies: eu-1, eu-2")]
    USR[("Read database<br/>every shard")]
    USAPP -->|"holds, seat streams"| USRD
    USAPP -->|"Pay, webhooks"| USW
    USAPP -->|"queries"| USR
  end
  subgraph EUC["eu-central-1 · home of cells eu-1, eu-2"]
    EUAPP["EKS services"]
    EURD[("Redis: eu-1, eu-2<br/>copies of every other cell's Redis")]
    EUW[("Write shards: eu-1, eu-2<br/>Failover copies: us-1, us-2, ap-1, ap-2")]
    EUR[("Read database<br/>every shard")]
    EUAPP -->|"holds, seat streams"| EURD
    EUAPP -->|"Pay, webhooks"| EUW
    EUAPP -->|"queries"| EUR
  end
  subgraph APS["ap-south-1 · home of cells ap-1, ap-2"]
    APAPP["EKS services"]
    APRD[("Redis: ap-1, ap-2<br/>copies of every other cell's Redis")]
    APW[("Write shards: ap-1, ap-2")]
    APR[("Read database<br/>every shard")]
    APAPP -->|"holds, seat streams"| APRD
    APAPP -->|"Pay, webhooks"| APW
    APAPP -->|"queries"| APR
  end

  REP(["PostgreSQL logical replication<br/>every shard into every read database, about 1 s"])
  GDS(["ElastiCache Global Datastore<br/>each cell's Redis copied to every region, under 1 s"])
  CF -->|"Reserve, Pay for Concert X (cell us-1)<br/>from any country"| USAPP
  CF -->|"queries from fans in Asia"| APAPP
  GA -->|"nearest region"| APAPP
  USW <-->|"Aurora Global Database:<br/>each shard to its failover region, under 1 s"| EUW
  APW -->|"under 1 s"| EUW
  USW & EUW & APW -.-> REP
  REP -.-> USR & EUR & APR
  USRD & EURD & APRD -.- GDS
```

- **Cells and shards.** Each region runs two or more cells and adds more as volume grows. catalog-service places each event in a cell of the region nearest its venue (the Americas in us-east-1, Europe and Africa in eu-central-1, Asia and Oceania in ap-south-1); an event expected to draw a mega on-sale gets a cell of its own. A cell's database is the **write shard** for its events and holds only them. What a cell contains, and how its data reaches every region: [§3.2](#32-cells-write-shards-and-read-databases). How it survives failures, and where it moves if its region is lost: [§3.3](#33-zones-regions-and-failover).
- **Routing.** Every event URL and booking call names the event's cell, and so its shard (for example `/events/us-1/…`), so the edge, and the one app image that runs in every region, route without a lookup. Each cell has a name in Route 53 that points at its active region; Amazon Application Recovery Controller (ARC) flips it during a failover. A region writes to a cell only while it holds that cell's **write lease**, read from ARC.
- **Users.** Dhoomdhaam's own identity service signs fans up and in. A fan's account is written once, in the catalog database in us-east-1, and every region signs fans in from its own read-only copy; shards name the fan only by the id in the signed session token, which every region checks locally ([database design §3.7](docs/database/DATABASE-DESIGN.md#37-users)).

| Request | Served by | Fan in Mumbai, event in New York |
|---|---|---|
| App files, images | Nearest CloudFront edge | 10–20 ms |
| Public queries: event page, seat map, counts | Nearest edge (1 s cache), else the nearest region's read database and its copy of the cell's Redis | 10–50 ms |
| My bookings | Nearest region's api-gateway and read database | 20–50 ms |
| Reserve, Pay | The event's cell, in its active region; the request crosses the ocean once | ≈ 300 ms |
| Payment status polls | Nearest region's copy of the cell's Redis | 20–50 ms |
| Payment provider webhooks | Any region: stored in its inbox, then forwarded to the payment's cell | — |
| Live updates | Nearest region's websocket-service, from its copy of the cell's Redis | 100–350 ms after the change |

### 3.2 Cells, write shards and read databases

Writes are **sharded by event location**, and **every region reads all the data**: each event is written in one place, its cell's database, and every region's read database holds every event.

| Term | Meaning |
|---|---|
| **Event** | A concert, match, festival or show that tickets are sold for |
| **Cell** | AWS's term for a self-contained, independently scaled copy of an application stack, built to limit how far a failure spreads (its blast radius). A Dhoomdhaam cell is a copy of the booking back end: its own Aurora database (its write shard), its own Redis, payment-service and job functions. It sells the tickets of the events assigned to it, and an event stays in one cell for life |
| **Write shard** | A cell's Aurora database: the only place its events' tickets, bookings and payments are written, and it holds nothing else. One event never spans shards |
| **Supercell** | The cells of one region, taken together (also an AWS term). They share the region's api-gateway, websocket-service, catalog-service and notification-service, and if the region is lost they all move to the same failover region |
| **Cell router** | The thin layer that sends each request to its cell: CloudFront Functions read the cell from the request path, and the cell's Route 53 name, switched by ARC, points at its active region |
| **Home region** | The region a cell runs in, nearest the venues of its events |
| **Active region** | Where the cell runs now: its home region, or its failover region after a failover. Only the active region holds the cell's write lease |
| **Read database** | One per region: an Aurora PostgreSQL cluster that holds every shard's data and the catalog, merged by PostgreSQL logical replication and typically about a second behind. Every query in the region reads it |
| **Cell's Redis** | The cell's ElastiCache Global Datastore: a read/write primary in its active region and read-only copies in the other regions, under a second behind. It holds the cell's holds, the seat state of its events and their **seat streams**, the ordered changes every region's websocket-service pushes to screens ([Redis design](docs/redis/REDIS-DESIGN.md)) |
| **Failover copy** | The cell's database in its failover region, kept under a second behind by Aurora Global Database. It serves no queries: a sale is confirmed only once it is stored there, and it is promoted if the home region is lost |
| **Failover region** | The nearest other region where Dhoomdhaam is running. If the home region is lost, it promotes the cell's failover copy and takes over the cell ([§3.3](#33-zones-regions-and-failover)) |

How the database of one cell, us-1, reaches every region:

```mermaid
flowchart LR
  subgraph USE["us-east-1 · home region of us-1"]
    W[("us-1 writer")] -->|"same cluster, milliseconds"| R[("us-1 readers<br/>in the other AZs")]
    RU[("Read database")]
  end
  subgraph EUC["eu-central-1 · failover region of us-1"]
    C1[("us-1 failover copy<br/>promoted if us-east-1 is lost")]
    RE[("Read database")]
  end
  subgraph APS["ap-south-1"]
    RA[("Read database")]
  end
  ANY["Pay and payment confirmations<br/>for a us-1 event, from any country"] --> W
  W -->|"Aurora Global Database, under 1 s"| C1
  W -.->|"logical replication, about 1 s"| RU
  W -.->|"logical replication"| RE
  W -.->|"logical replication"| RA
  BUS["Browsing in the Americas"] -->|"queries"| RU
  BEU["Browsing in Europe"] -->|"queries"| RE
  BAP["Browsing in Asia"] -->|"queries"| RA
```

Every cell's database is copied the same way: **each region's read database holds every shard**, and each shard has one failover copy, in the nearest other region.

| Region | Write shards (the cells it runs) | Failover copies it keeps | Read database |
|---|---|---|---|
| us-east-1 | us-1, us-2, and the catalog database | eu-1, eu-2 | Every shard and the catalog |
| eu-central-1 | eu-1, eu-2 | us-1, us-2, ap-1, ap-2, and the catalog database (also read at sign-in) | Every shard and the catalog |
| ap-south-1 | ap-1, ap-2 | A read-only copy of the catalog database, read at sign-in | Every shard and the catalog |

- **Writes go to the event's shard.** Pay and payment confirmations for an event are written only by its cell's database writer, in the cell's active region, whichever country the fan is in. Reserve writes no database at all: a hold lives in the cell's Redis until the fan pays ([§3.5](#35-key-flows)). A distant fan's request crosses the ocean once (≈ 300 ms). No region ever holds a second writable copy of a shard ([§11](#111-key-decisions)).
- **Reads stay local, in one database.** Every query (event pages, the event list, search, counts, "my bookings") reads the nearest region's read database, which subscribes to every shard and to the catalog. Lists that span shards are single queries, with nothing merged in the app. Live seat status comes from the region's copy of the cell's Redis instead, because holds not yet paid for are in no database.
- **Merging is safe by design.** Every key is a UUIDv7 made by the app, so rows from different shards never collide. Each shard publishes only the tables it owns; the catalog rows it keeps for its own joins reach the read database once, from the catalog database. Read databases are read-only to the app, and schema changes reach them before the shards.
- **Redis follows the database.** Each cell's Redis has its primary in the cell's active region and a read-only copy in each other region, so holds are taken in one place and seat state, seat streams and payment status are read in every region ([Redis design](docs/redis/REDIS-DESIGN.md)).
- **Read databases show, the writer decides.** A read database can be a second or two behind, so it shapes what fans *see*, never who gets a seat: every hold is decided by the cell's Redis and every sale by its writer ([§5.2](#52-preventing-double-booking)).
- **Catalog.** Places, venues, seat maps, performers, genres and users are global data, kept in one catalog database: its writer in us-east-1, and a read-only copy in each other region (Aurora Global Database), the eu-central-1 one also its failover copy. It feeds every read database like a shard, password hashes excepted. When an event is placed in a cell, the venue and seat map it uses are copied into that cell's shard, so booking never reads across databases.

Across regions, each job is done by one service:

| Across regions | Done by |
|---|---|
| Copy each shard to its failover region, and the catalog database to every region | Aurora Global Database: storage-level replication, under 1 s |
| Merge every shard and the catalog into each region's read database | PostgreSQL logical replication: a publication on each writer and a subscription in each read database, about a second behind |
| Copy each cell's Redis (holds, seat state, seat streams, payment status) to the other regions | ElastiCache Global Datastore: under 1 s |
| Send page loads, queries, Reserve and Pay to the right region | CloudFront, Route 53 and ARC |
| Connect each device's WebSocket to the nearest healthy region | Global Accelerator: it routes connections and copies no data |
| Carry forwarded webhooks and logical replication between regions | AWS Cloud WAN private links |
| Keep each cell's secrets in its failover region | Secrets Manager replication |

### 3.3 Zones, regions and failover

Dhoomdhaam runs in three regions, each over 3 Availability Zones (AZs). Each cell is **active in one region at a time**, its home region, with one database writer and every part spread over the region's 3 AZs. A failure is handled at the smallest level that can absorb it:

| What fails | What takes over | Booking for the cell's events |
|---|---|---|
| A pod, a node or a whole AZ | The other AZs: each region runs enough to lose one AZ without scaling. Kubernetes restarts pods in seconds, and Karpenter adds nodes in about a minute | Continues; requests in flight are retried |
| The cell's Aurora writer | A reader in another AZ is promoted; no committed data is lost | Reserve continues in Redis; payments pause < 30 s |
| A primary node of the cell's Redis | A replica in another AZ is promoted in seconds. Holds taken in its last moment may be lost: those fans pick again, and the claim at Pay stops any seat being sold twice | Reserve pauses a few seconds |
| All of the cell's services | Recreated in the same region: a bad release is rolled back automatically, and anything else lost is re-applied from Git by Argo CD, with images already in the region. The data stays in Aurora and Redis | Back in about a minute |
| The whole home region | The cell's **failover region** promotes its failover copy of the cell's database and its copy of the cell's Redis, and takes the cell's requests, writes included | Pauses ~6 min, then runs from the failover region |

A cell that is still down two minutes after a failure (for example, because its region's cluster or database service is impaired) fails over the same way, even if the rest of its region is up. Bad data and bad releases are the exception: a failover would carry them along, so they are rolled back or restored inside the region ([§8.4](#84-backups-and-disaster-recovery)).

**Failover region.** A cell's failover region is the nearest other region where Dhoomdhaam is running; no region runs only as a standby. That region already serves its own cells and fans, has a read database with every shard's data, and keeps the cell's failover copy and a full-size copy of the cell's Redis ([§3.2](#32-cells-write-shards-and-read-databases)). It also keeps the cell's services running at small size, idle until it holds the cell's write lease, with capacity reserved to run them at full size.

| Home region (its cells) | Failover region | Added round trip for fans near the venue |
|---|---|---|
| us-east-1 (us-1, us-2) | eu-central-1 | ≈ 90 ms |
| eu-central-1 (eu-1, eu-2) | us-east-1 | ≈ 90 ms |
| ap-south-1 (ap-1, ap-2) | eu-central-1 | ≈ 120 ms |

The catalog database follows the same rule: its writer in us-east-1 fails over to eu-central-1. The rule holds as regions are added: with a region in Singapore, the ap-south-1 cells would fail over there instead. If a failover region is impaired too, the next nearest takes over, more slowly, because it has no capacity reserved for the cell.

**Confirmed in two regions.** A sale is confirmed to the fan only once it is also stored in the cell's failover copy, typically 0.1–0.3 s after it commits, so losing the home region never loses a sale a fan was told about. If the failover copy can't be reached within a few seconds (its region is impaired, or the cell already runs there after a failover), the read database of the next nearest region counts instead.

**Example: the region of a Mumbai concert is lost.** The concert is in cell ap-1, so its holds are taken and its sales written in ap-south-1, whichever country the fan is in.

1. **Browsing moves at once.** CloudFront and Global Accelerator send the region's fans to the nearest healthy region, whose read database already holds every event.
2. **The cells move in about 6 minutes.** For ap-1 (ap-2 moves the same way), ARC moves its write lease to eu-central-1, the failover copy there becomes the writer, the copy of ap-1's Redis there becomes its primary, its services there scale to full size on the reserved capacity, and its name points there. Every sale confirmed before the loss is already in that copy, and so is almost every hold: only holds taken in the last second before the loss are gone, and those fans pick their seats again. From then on eu-central-1 takes every Reserve, Pay and webhook for the concert, and every read database subscribes to ap-1's new writer. Fans in Mumbai keep booking, with one extra round trip to Frankfurt (Reserve ≈ 210 ms instead of ≈ 90 ms).
3. **The home region is rebuilt.** When AWS restores ap-south-1, Terraform and Argo CD recreate from Git whatever it lost, Aurora Global Database brings ap-1's old database back as its failover copy, and Global Datastore its Redis as a copy; both catch up with the new primary.
4. **The cells move back** in a planned switchover at a quiet time, never during an on-sale, with no data lost; writes pause for a minute or two ([§8.4](#84-backups-and-disaster-recovery)).

### 3.4 Inside a region

```mermaid
flowchart LR
  CF["CloudFront"] --> GW["api-gateway<br/>tRPC + webhook routes"]
  GA["Global Accelerator"] --> WS["websocket-service<br/>Centrifugo + seat-feed relay"]
  GW <--> RL[("Regional Redis<br/>rate limits")]
  GW -->|"webhooks"| INB[("Webhook inbox<br/>SQS")]
  GW --> CAT["catalog-service"]
  GW -->|"queries"| RDB[("Read database<br/>every shard + catalog")]
  GW -->|"snapshots, payment status"| LCP[("Copies of other cells' Redis<br/>Global Datastore, read-only")]
  WS -->|"seat streams"| LCP
  subgraph CELL["Cell (one of several in the region)"]
    BR[("Cell's Redis primary<br/>holds, seat state, seat streams,<br/>pools, waiting room, payment status")]
    W[("Aurora writer: write shard<br/>+ outbox")]
    PAY["payment-service"]
    WK["worker-service<br/>Lambda functions"]
    Q[("SQS<br/>hold timers, jobs")]
    PAY -->|"checkout, sale"| W
    PAY --> BR
    PAY -->|"jobs"| Q
    Q --> WK
    WK -->|"free unpaid seats, outbox"| W
    WK -->|"checks, refunds"| PAY
    WK --> BR
  end
  GW <-->|"Reserve: one script"| BR
  GW -->|"timer message"| Q
  SCH["EventBridge Scheduler<br/>sweeper, relay, audit"] --> WK
  GW -->|"Pay, forwarded webhooks"| PAY
  PAY <--> PSP["Payment providers<br/>primary + secondary"]
  PAY -.->|"sale arrived?"| FC[("Failover copy<br/>in the failover region")]
  W -->|"Aurora Global Database"| FC
  W -.->|"logical replication"| RDB
  WK --> NOT["notification-service<br/>SES, SNS"]
  BR -->|"seat streams, read and batched by the seat-feed relay"| WS
  BR -->|"Global Datastore"| RCP[("Copies of this cell's Redis<br/>in the other regions")]
  CAT -->|"events, with copies of<br/>their venue and seat map"| W
  CAT --> CDB[("Catalog database<br/>writer in us-east-1,<br/>read-only copy per region")]
```

Only the **api-gateway** and the **websocket-service** are public. Everything else sits in private subnets.

| Tier | AWS service | Setup in every region |
|---|---|---|
| Services | Amazon EKS | Shared by the region: api-gateway, websocket-service, catalog-service, notification-service. Per cell: payment-service, plus a small copy in the cell's failover region with capacity reserved for full size. Sized to lose one AZ without scaling; Horizontal Pod Autoscaler and Karpenter add room above that |
| WebSockets | Centrifugo (open source) on EKS + Network Load Balancer + Global Accelerator | A Centrifugo cluster with its own Redis, fed by a seat-feed relay that reads every cell's seat streams from the region's own Redis clusters and batches them; scaled on open connections |
| Database | Aurora PostgreSQL + RDS Proxy | Per cell, its write shard: 1 writer + 2 readers over 3 AZs, and a failover copy with a writer-sized instance in its failover region (Aurora Global Database). Per region, one read database: an Aurora cluster that subscribes to every shard and the catalog by logical replication, with Serverless v2 readers over 3 AZs that grow with local reads. The catalog database: its writer and a reader in us-east-1, and a read-only copy in eu-central-1 (also its failover copy) and ap-south-1, read at sign-in |
| Redis | ElastiCache for Redis | Per cell: one Redis, a Global Datastore in cluster mode, with its primary cluster in the cell's active region and read-only copies of the same size in the other two regions. Per region: a rate-limit Redis and Centrifugo's Redis, not copied. All multi-AZ, with a replica for every primary |
| Background jobs | AWS Lambda + SQS + EventBridge Scheduler | Per cell: the worker-service functions, queues for hold timers, tickets and refunds (each with a dead-letter queue), and schedules for the sweeper, outbox relay and audit, in its home and failover regions. They act only in the region holding the cell's write lease |
| Webhooks | Amazon SQS | One inbox per region |
| Routing | CloudFront Functions + Route 53 + ARC | Cell from the request path; cell name → active region; write leases |
| Identity | Dhoomdhaam's identity service on EKS + AWS KMS | Accounts in the catalog database, read from its copy in every region; session tokens signed with a multi-region key and checked in every region |
| Network | AWS Cloud WAN | Private links between regions for webhook forwarding and logical replication |

### 3.5 Key flows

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
  Note over GW: One Redis script in the event's cell:<br/>hold every seat for 10 min, all or nothing,<br/>and append "held" to the seat stream,<br/>then a timer message delayed to the expiry
  GW-->>UI: held for 10 minutes
  GW-)WS: "held" (seat stream, copied to every region)
  UI->>GW: Pay (idempotency key)
  GW->>PAY: forward to the event's cell
  Note over PAY: one transaction: claim the seats,<br/>booking HELD, payment INITIATED
  PAY->>PSP: create payment
  PAY-->>UI: PROCESSING + client secret
  UI->>PSP: complete in provider SDK (3-D Secure, wallet, UPI)
  PSP->>GW: signed webhook → inbox → payment's cell
  GW->>PAY: forward from the inbox
  Note over PAY: one transaction: payment SUCCEEDED,<br/>seats SOLD, booking CONFIRMED, "send tickets" job,<br/>then wait until the failover copy has it
  PAY-)WS: "sold" (seat stream)
  UI->>GW: poll payment status (own region's copy of the cell's Redis)
  GW-->>UI: SUCCEEDED, show tickets
```

**Life of a seat:**

```mermaid
stateDiagram-v2
  [*] --> AVAILABLE
  AVAILABLE --> HELD: Reserve, 10 minutes, in Redis only
  HELD --> HELD: claimed in the database at Pay, +5 minutes if still paying at expiry (at most twice)
  HELD --> SOLD: webhook confirms payment
  HELD --> AVAILABLE: expired unpaid, or 3rd failed payment
  SOLD --> [*]
```

**Every flow at a glance:**

| Flow | What happens | Full design |
|---|---|---|
| **Browse** | Public queries are served from the nearest edge's 1-second cache, else the nearest region's read database, which holds every event. The app opens one WebSocket to the nearest region and gets a snapshot of held and sold seats from that region's copy of the cell's Redis, then only the seats that change | [websocket-service](docs/services/websocket-service.md) |
| **Waiting room** | Switches on for a scheduled hot on-sale, or by itself when demand passes what the cell can take. Fans queue in the event's cell with a random place for early arrivals, held as a signed token by the app. Admissions follow the writer's health and need a signed token for Reserve | [api-gateway §7](docs/services/api-gateway.md#7-waiting-room) |
| **Reserve** | The button is disabled while the request runs. Rate limit → one Redis script in the event's cell checks the idempotency key and the fan's limits and holds every chosen seat for 10 minutes, all or nothing, in about 2 ms, and appends "held" with its expiry time to the event's seat stream in the same step; nothing is written to the database → a timer message is queued for the expiry. If any seat is already taken, nothing is held and the fan gets "just taken" (HTTP 409) with the nearest free seats | [api-gateway §4](docs/services/api-gateway.md#4-reserve-flow) |
| **Pay** | Repeat check on the idempotency key → the hold is checked in Redis → one transaction in the cell's writer claims its seats if still free, creates the booking `HELD` and records the payment `INITIATED` → created at the market's provider (the secondary if the primary is down), outside any transaction → `PROCESSING` → client secret returned. The fan completes the payment in the provider's SDK | [payment-service §3](docs/services/payment-service.md#3-pay-flow-started-synchronously-confirmed-asynchronously) |
| **Confirm** | The gateway checks the webhook's signature, stores it in its region's inbox and answers at once → it is forwarded to the payment's cell and recorded once → one transaction: payment `SUCCEEDED`, seats `SOLD`, booking `CONFIRMED`, "send tickets" job → once the sale is also in the cell's failover copy (typically 0.1–0.3 s), one Redis script writes the status, marks the seats sold and appends "sold" to the seat stream. The app polls its own region's copy every 1.5–3 s; if no webhook arrives within 15 s, payment-service asks the provider | [payment-service §3](docs/services/payment-service.md#3-pay-flow-started-synchronously-confirmed-asynchronously) |
| **Payment fails** | Each failure uses one of 3 attempts. The third frees the seats in the same transaction → "freed" is published → the fan starts again | [payment-service](docs/services/payment-service.md#attempts-and-freeing-seats) |
| **Hold expires** | A hold not yet paid for counts as free in Redis, in every region, from its expiry time, so the seat is free to every Reserve at once, and screens grey it back in from their own timers. Within seconds, the worker-service's timer (an SQS message delayed to the expiry) clears what is left: a hold that never reached Pay only in Redis; one that did is freed in the database and recorded in seat history. Then "freed" is appended to the seat stream (Redis announces nothing by itself) and the fan is told. A payment still processing extends the hold by 5 minutes, at most twice. A sweeper every minute catches anything missed | [worker-service §3](docs/services/worker-service.md#3-hold-expiry-freeing-seats-that-were-not-paid) |
| **Late success** | A payment that succeeds after its hold was freed → `REQUIRES_REFUND` → refund job → `REFUNDED`, and the fan is e-mailed | [worker-service §5](docs/services/worker-service.md#5-follow-ups) |
| **New event** | An admin creates it from the catalog's venues and seat maps → catalog-service places it in a cell of the venue's region and copies the venue and seat map into that cell's shard; the event's URLs name the cell | [Database design §6](docs/database/DATABASE-DESIGN.md#7-admin-building-a-seat-plan) |
| **Cell failover** | When the home region is lost: fence it → promote the cell's failover copy in the nearest region running Dhoomdhaam → promote its copy of the cell's Redis, which keeps almost every hold, and correct it from the database → point the cell's name there → reconcile with the provider → resume, in about 6 minutes. The read databases subscribe to the new writer. The cell moves back in a planned switchover once its home region is rebuilt | [§3.3](#33-zones-regions-and-failover), [§8.4](#84-backups-and-disaster-recovery) |

---

## 4. Services

| Component | Role | Design |
|---|---|---|
| **web-app** (React, TypeScript) | Event page, live seat map, picker, hold countdown, checkout in the provider's components, waiting room, my bookings | — |
| **api-gateway** (Node.js, tRPC) | The only public API: auth, rate limits, idempotency, waiting room, every query (from its region's read database and its copies of the cells' Redis). Takes holds itself in the primary of the event's cell's Redis, sends payments to the cell, stores webhooks in its region's inbox, and answers payment status from its own region's copy of the cell's Redis | [api-gateway.md](docs/services/api-gateway.md) |
| **payment-service** (Node.js, one per cell) | Owns checkout and payments: when the fan pays, claims the held seats in the cell's database, then starts the payment with the market's primary or secondary provider; confirms it from webhooks once the sale is stored in two regions; counts attempts. The only service that talks to the providers | [payment-service.md](docs/services/payment-service.md) |
| **worker-service** (Node.js on AWS Lambda, one set per cell) | All background work, triggered by SQS and EventBridge Scheduler: hold-expiry timers and the sweeper, outbox relay, tickets, refunds, audits, failover rebuild and reconciliation. No servers and no workflow engine | [worker-service.md](docs/services/worker-service.md) |
| **websocket-service** (Centrifugo + a Node.js seat-feed relay) | Pushes seat changes to fans from the nearest region, read from the seat streams in that region's copy of each cell's Redis, and each fan's own hold updates on a personal channel; recovers missed changes on reconnect; changes no booking data | [websocket-service.md](docs/services/websocket-service.md) |
| **catalog-service** (Node.js) | Places, venues, seat maps, performers, events, tiers and prices, managed by admins; chooses each event's cell, and so its write shard, and copies the venue and seat map it uses into that shard | [DATABASE-DESIGN.md](docs/database/DATABASE-DESIGN.md) |
| **notification-service** (Node.js) | Ticket and refund messages through Amazon SES (e-mail) and Amazon SNS (SMS), with the buyer's e-mail from the booking and the phone number from the fan's account | — |

**Stack:**
- **Monorepo:** Turborepo with `apps/web`, `apps/api-gateway`, `services/*` and shared `packages/*` (tRPC types, Redis scripts, seat changes, job definitions).
- **Frontend:** React, TypeScript, Vite, tRPC and TanStack Query, the provider's web SDK; served from S3 through CloudFront.
- **Backend:** Node.js and TypeScript, with Zod validation and mTLS between services; Centrifugo (open source) for WebSockets, with its JavaScript SDK in the app.
- **Data and jobs:** Aurora PostgreSQL 18.6.2 (Global Database for failover copies, logical replication into each region's read database) with RDS Proxy, ElastiCache for Redis (Global Datastore), AWS Lambda, Amazon SQS, EventBridge Scheduler, S3.
- **Payments:** two providers per market (Stripe, Adyen, Razorpay or PayPal) through API, SDK and signed webhooks; a PSP simulator in development.

---

## 5. Data & Double-Booking

### 5.1 Where data lives

| Store | Holds |
|---|---|
| **Aurora writer** (one per cell, its write shard, in its active region) | The cell's events with copies of the venues and seat maps they use, their tickets, and every booking from Pay on, with its payments, seat history and outbox: the source of truth. Holds not yet paid for are not here |
| **Failover copy** (one per shard, in its failover region) | The whole shard, under a second behind. A sale is confirmed once it is here; it is promoted in a failover |
| **Read database** (one per region) | Every shard and the catalog, merged by logical replication, about a second behind: every query that the edge cache doesn't answer ([§3.2](#32-cells-write-shards-and-read-databases)) |
| **Catalog database** (writer in us-east-1, a read-only copy in every region) | Places, venues, seat maps, performers and genres, managed by admins; users and their password hashes, written by the identity service. It feeds every read database, password hashes excepted |
| **Cell's Redis** (per cell: primary in its active region, a read-only copy in every other region) | Holds until the fan pays (each with its fan, tickets, prices and expiry), each event's seat state and seat stream, GA pools, fan limits, idempotency keys, waiting room, payment status for polling (Aurora is its fallback). Everything except the unpaid holds can be rebuilt from the database ([Redis design](docs/redis/REDIS-DESIGN.md)) |
| **Rate-limit Redis** and **Centrifugo's Redis** (per region, not copied) | Rate limits; Centrifugo's channel history and the stream the seat-feed relay feeds it through |
| **SQS** | Per region: webhooks not yet delivered to their cell. Per cell: hold timers, and ticket and refund jobs waiting to run |
| **S3** | Venue, event and performer images; backups and archives of past events |

```mermaid
erDiagram
  EVENT ||--|{ TIER : "VIP, FRONT_ROW, GA"
  TIER ||--|{ TICKET : contains
  USER ||--o{ BOOKING : "pays for"
  BOOKING |o--o{ TICKET : "one owner per ticket"
  BOOKING ||--o{ PAYMENT : "up to 3 attempts"
```

Until the fan pays, a hold lives only in the cell's Redis. At Pay it becomes a booking in its `HELD` state, with the hold's id, and the same booking is confirmed when the payment succeeds. The full schema is in [DATABASE-DESIGN.md](docs/database/DATABASE-DESIGN.md).

- **Consistency.** Holds and sales are strongly consistent: one Redis primary decides each event's holds and one writer (its shard's) its sales, ACID, with every commit stored in three AZs and every sale confirmed only once it is in a second region. What fans *see* is eventually consistent: read databases are about a second behind, the edge cache one second, and screens update live. A stale screen can lead to "just taken", never to an oversell.
- **Retention.** Idempotency keys 24 h; holds expire with their time; bookings, payments and seat history 7 years (archived to S3); backups 35 days.

### 5.2 Preventing double-booking

Three ways a ticket could be sold twice, all settled in the event's cell:
- **The same fan twice** (double click, retry, refresh): disabled button, idempotency key, one hold per fan per event, unique constraints.
- **Two fans, same seat:** the cell's Redis script holds the seat for the first in about a millisecond; the other gets "just taken" (HTTP 409) with nearby free seats. The database confirms the winner's claim at Pay.
- **Two fans, two continents:** the copy of the cell's Redis in a fan's own region is read-only, so both requests reach the event's cell, and it is the same race as above.

| # | Layer | Where | Stops |
|---|---|---|---|
| 1 | **One cell, one writer, one lease** | Edge + write lease | Two regions deciding the same ticket, even during a failover: other regions hold only read-only copies of the cell's database and Redis |
| 2 | **Button disabled in flight** | React app | Accidental double clicks (UX only, never trusted) |
| 3 | **Waiting room + rate limits** | Redis | Floods and bots |
| 4 | **Idempotency key** | Redis + Aurora | Retries creating a second hold or charge |
| 5 | **One action at a time** | Redis | A second Reserve from the same fan with a different key |
| 6 | **Seat hold** (one script, 10 min) | The cell's Redis | Two fans for one seat: the first hold wins, the other gets "just taken" with alternatives |
| 7 | **Conditional claim at Pay** | Aurora writer | A seat claimed only if still free, so a hold lost in a Redis failover can never sell a seat twice |
| 8 | **Constraints** | Aurora writer | One owner per ticket, one active booking per fan per event, unique payment keys |
| 9 | **Audit every minute** | worker-service | Drift between Redis and the database is repaired from the database; a mismatch inside the database pauses that event's sales and pages on-call |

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
    B->>GW: reserve A12
    GW->>RD: hold A12 for Bob
    RD-->>GW: already held
    GW-->>B: 409 just taken, nearest free seats offered
  end
  A->>PAY: pay (through the gateway)
  PAY->>DB: claim A12 only if still free
  DB-->>PAY: claimed, payment started
```

Losers never reach the database, and neither does Reserve: 500 fans racing for 100 GA tickets produce exactly 100 holds in Redis, and the writer sees only the fans who go on to pay. A fan in Mumbai and one in New York clicking the same seat are decided by arrival order at the cell's Redis; what Mumbai's screen showed only affects what that fan *sees*, never who wins. Payments are protected the same way: the same key returns the same payment, the provider gets our payment id as its own idempotency key, and a booking is never freed while its payment is processing.

---

## 6. Integration

| From → to | Style | Notes |
|---|---|---|
| App → api-gateway | Synchronous tRPC over HTTPS | One round trip per action |
| App → api-gateway: payment status | Polling every 1.5–3 s, up to 30 s | Read in ~2 ms from the copy of the cell's Redis in the fan's own region |
| api-gateway → payment-service (in the event's cell), catalog-service | Synchronous internal call, mTLS | Deadlines, circuit breakers, idempotency key passed through |
| Payment provider → payment-service | Signed webhook → the receiving region's inbox → the payment's cell | Acknowledged once stored; forwarded until delivered; each event recorded once |
| Any service → background work | Outbox entry committed with the change (for a hold, a timer message right after Reserve) → SQS message → worker-service on Lambda | A sweeper and an outbox relay every minute catch any message not sent; every job is safe to run twice |
| Seat changes → fans | Appended to the event's seat stream by the script that makes the change → copied to every region by Global Datastore → seat-feed relay → Centrifugo → WebSocket | Never read back from database replication; read and batched in each region about every 100 ms (200 ms under extreme load) |
| Shards → read databases | PostgreSQL logical replication | Every shard and the catalog into every region's read database, about a second behind; read-only to the app |

**Rules.** Only the api-gateway and the websocket-service are public. No request waits for a bank. Background work goes only through the outbox. Every call has a deadline and every action is idempotent, so retries are safe; each service retries at most once per call, with jittered backoff and within a retry budget, and apps back off with jitter too, so a recovering writer is never flooded.

**External systems.** Payment providers (API, SDK, webhooks), Amazon SES and SNS (e-mail, SMS) and CloudFront (static app). Each sits behind an adapter; payments have a primary and a secondary provider per market.

---

## 7. Security & Compliance

| Area | Design |
|---|---|
| **Exposure** | Browsers reach only CloudFront, Global Accelerator and the provider's own components; providers reach only the webhook routes. Everything else is private |
| **Identity** | Sign-up and sign-in through Dhoomdhaam's identity service, with Argon2id password hashes in the catalog database, read at sign-in from its copy in the fan's region. It issues short-lived session tokens (ES256) signed with a multi-region KMS key, checked locally and renewed in any region; services take the user id only from the token; roles plus ownership checks |
| **Webhooks** | Signature checked on the raw bytes before the inbox and again in payment-service, old or repeated events rejected, amount and hold matched; WAF limits the routes to provider IP ranges |
| **Service to service** | mTLS, network policies (payment-service accepts calls only from the gateway and the worker-service), an IAM role per pod and per function, a read-only Redis user for the seat-feed relay, a replication-only database user for the read databases |
| **Data** | TLS 1.3 in transit, KMS encryption at rest, secrets in AWS Secrets Manager replicated to each cell's failover region (provider API keys held only by payment-service), personal data encrypted at rest; fan accounts reach every region's read database |
| **Abuse** | WAF Bot Control and CAPTCHA, Shield Advanced, per-user limits, 8 tickets and one active hold per fan per event, admission tokens bound to user and event |
| **Compliance** | PCI DSS: card data goes straight to the provider and never touches Dhoomdhaam. GDPR/CCPA and India's DPDP Act (erasure on request; residency of copied personal data: [database design §10](docs/database/DATABASE-DESIGN.md#10-open-questions)), SOC 2 controls, all-in pricing (FTC), BOTS Act and WCAG 2.2 AA |

---

## 8. Reliability & Performance

### 8.1 Availability

**How 99.99% is measured.** Booking availability is the share of valid Reserve, Pay and payment-status requests that succeed, measured at the edge over 30 days across all events. "Just taken" and a card decline count as successes; provider outages and paused events count as failures. 99.99% leaves 0.01% of requests: the equivalent of about **4.3 minutes** of full outage a month.

**How the budget is spent.** Each failure costs its duration × the share of bookings it touches. Cells keep that share small: one cell carries about a sixth of bookings.

| Failure | Expected | What it touches | Budget used per month |
|---|---|---|---|
| Aurora writer failover | ≤ 2 a month | One cell's payments pause < 30 s; Reserve continues | ≈ 5 s |
| Redis node failover | ≤ 2 a month | One cell's Reserve, a few seconds | ≈ 2 s |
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
| All of a cell's services | Recreated in the same region within about a minute: a bad release is rolled back automatically, and anything else lost is re-applied from Git by Argo CD, with images already in the region. Aurora and Redis keep the cell's data | That cell's bookings pause about a minute |
| An AZ | Each region already runs enough to lose one AZ without scaling. Zonal autoshift moves traffic away from an impaired AZ, and writers and Redis primaries there fail over | Requests in flight retried; writes in the affected cells pause < 30 s |
| A cell's Aurora writer | A reader in another AZ is promoted; RDS Proxy holds connections; no committed data is lost. Reserve continues in Redis; Pay answers "try again" and webhooks wait in their inbox. The waiting room pauses admissions and ramps back up | That cell's payments pause < 30 s |
| A primary node of a cell's Redis | A replica is promoted in seconds. Holds taken in the last moment may be lost: their fans are told to pick again, and the claim at Pay stops a seat being sold twice. Waiting-room order survives in fans' signed place tokens | That cell's reserves pause briefly; a few fans pick again |
| A cell's Redis, for longer | The waiting room stops admitting and fans keep their place; Reserve for that cell's other events takes the hold straight in the database (Pay's claim, taken early), with a cap on concurrent claims | Slower reserves; queued on-sales wait |
| Rate-limit Redis | Rate limits fall back to WAF rules | None for booking |
| A region's copy of a cell's Redis, or copying to it | The region's relay and api-gateway read the nearest other copy, or the primary, across regions until it is back; holds and sales don't use copies | Live updates and payment status slightly slower there |
| A region's read database | Its queries move to the next nearest region's read database while its readers recover; holds and sales don't use it | Slower browsing for a while |
| Payment provider | Circuit breaker opens; new payments go to the market's secondary provider; holds stay valid | A different checkout for about a minute |
| Webhook delivery | Webhooks wait in the receiving region's inbox until the cell takes them; payment-service asks the provider after 15 s | Longer "confirming" |
| worker-service (Lambda, SQS, Scheduler) | Messages wait in their queues and are retried; the sweeper and outbox relay catch anything missed within a minute. Seats still return on time, because a hold past its expiry counts as free to every script and read, expired bookings count as free in the database, and screens keep their own timers | Late e-mails |
| websocket-service | Devices reconnect to another pod or region and get a snapshot | Updates pause 1–2 s |
| Catalog database writer | Its eu-central-1 copy is promoted; sign-ins, renewals, browsing and sales go on from the copies, read databases and shards | Admin edits and sign-ups wait a few minutes |
| Identity service in one region | Signed-in fans keep their session tokens, renewed by any region; sign-ins go to the nearest other region | None |
| **A whole region** | Browsing moves to the nearest healthy region at once; its cells fail over to their failover region, the nearest region running Dhoomdhaam, with every confirmed sale ([§3.3](#33-zones-regions-and-failover), [§8.4](#84-backups-and-disaster-recovery)), and move back once their region is rebuilt | Booking for those cells pauses ~6 min; holds taken in the last second are lost |

### 8.2 Scale

- **Reads (10–20k/s):** the edge's 1-second cache absorbs repeated public queries; the rest are served in each fan's region by its read database, whose readers scale out (up to 15), and by its copies of the cells' Redis.
- **Writes:** Reserve costs one Redis script, so only fans who pay reach a writer. The waiting room admits ~300 buyers/s per hot event, slower when the writer is under strain. Each cell has its own writer, a mega on-sale gets a cell of its own, and new cells are added as volume grows.
- **Payments:** no open connection per payment; a poll is a 2 ms read of the cell's Redis in the fan's own region.
- **50k WebSockets:** spread over Centrifugo pods in every region, with spare room for a neighbor region's fans.
- **Background jobs:** Lambda scales with each queue's depth, with a cap per queue so a burst of expiries can't flood a cell's writer.
- **Spare capacity:** every region carries enough to lose an AZ without scaling, and reserves capacity for the cells it takes over if a nearby region is lost: eu-central-1 for the cells of us-east-1 or of ap-south-1 (one region is lost at a time), and us-east-1 for those of eu-central-1.
- **Spikes:** capacity is raised before every scheduled on-sale, and the waiting room switches on by itself for an unscheduled one. Under extreme load, history and analytics are shed first; holds, payments and webhooks are never shed.

### 8.3 Latency

| p95 | Fan near the event's cell | Fan on another continent |
|---|---|---|
| **Reserve** | ≈ 90 ms | ≈ 300 ms |
| **Start payment** | ≈ 240 ms | ≈ 450 ms |
| **Payment status poll** | ≈ 45 ms | ≈ 45 ms (own region's copy) |
| **Queries** | 10–50 ms | 10–50 ms (own edge or region) |

Reserve is one backbone round trip (40–245 ms), plus one Redis script (≈ 2 ms) that also appends the change to the seat stream; it never waits for a database. Pay adds the checkout transaction (≈ 15 ms) and the provider's API (~120 ms). The bank's checks happen in the provider's SDK, outside any request, and confirmation waits for the sale to reach a second region (typically 0.1–0.3 s) inside the app's polling. After a failover, a cell answers from its failover region until it moves back. Fans near its venues then add one round trip to that region (≈ 90–120 ms with today's regions): Reserve takes ≈ 180–210 ms instead of ≈ 90 ms, still within the 500 ms target.

### 8.4 Backups and disaster recovery

| Scenario | Data loss (RPO) | Recovery (RTO) |
|---|---|---|
| Server or AZ failure | 0 | < 30 s |
| All of a cell's services | 0 | ~1 min, recreated in the same region |
| Region lost | None for confirmed sales, each already stored in a second region. Payments still in flight are restored from provider records before sales reopen; holds taken in the last second are lost | ~6 min, in the failover region |
| Bad change or corruption | Point-in-time restore (35 days, copied to a second region), one cell | ~1 h for that cell's events |
| A cell's Redis lost in its region | Holds not yet paid for; their fans pick again. Sold seats, the holds of bookings and GA pools are rebuilt from the database; queues from fans' place tokens | Minutes |

**Cell failover** to its failover region (runbook in ARC, drilled every quarter for each cell):

| Step | What happens | Time |
|---|---|---|
| 1. Detect | Cell health is checked from all three regions. If the home region is lost, or the cell is still down two minutes after a failure, on-call confirms the prepared plan | ≤ 2 min |
| 2. Fence | ARC moves the cell's write lease to the failover region. The old region stops writing to the cell within seconds, and stops on its own if it can't renew the lease | < 30 s |
| 3. Promote | Aurora Global Database promotes the cell's failover copy and Global Datastore the copy of the cell's Redis there (both started by the runbook), and the cell's services there scale to full size on the reserved capacity; the old clusters come back only as copies | ~1 min |
| 4. Route | The cell's Route 53 name now points at the failover region; the edge, webhook forwarding and websocket pods follow it. No CloudFront or other AWS configuration changes | ~1 min |
| 5. Restore | The failover region's worker-service checks the promoted Redis against the promoted database and corrects every booking and sold seat from it (holds taken in the last second before the loss are gone, and their fans pick again), and reconciles every payment the provider confirmed since the start of the loss window; its sweeper and outbox relay pick up every expired booking and unsent job from the promoted database. Every read database subscribes to the new writer and copies the shard again in the background, showing the data from just before the loss until it has | ~1 min |
| 6. Resume | Queued fans rejoin the waiting room in their places; admissions ramp back up | seconds |

**Moving back**, once the home region is healthy (planned, drilled with every failover):

| Step | What happens | Time |
|---|---|---|
| 1. Rebuild | Terraform and Argo CD recreate from Git whatever the home region lost; the cell's old database there has rejoined as its failover copy and caught up | Depends on the outage |
| 2. Switch over | At a quiet time, never during an on-sale: admissions pause, Aurora Global Database's switchover moves the writer home with no data lost and Global Datastore moves the cell's Redis primary home with its open holds, ARC moves the write lease and the cell's name back, and the read databases subscribe to the writer at home | Writes pause a minute or two |
| 3. Restore | The home region's worker-service checks the cell's Redis against the database and admissions ramp back up; the failover region shrinks the cell's services back to small size | ~1 min |

---

## 9. Observability

- **Tracing:** OpenTelemetry from the browser through every service, webhook and job, across regions.
- **Metrics** (Managed Prometheus and Grafana): rate, errors and duration per endpoint and per cell; Aurora and Redis saturation; failover-copy lag, each read database's replication lag per shard, and the copy lag of each cell's Redis; time for a sale to reach a second region; holds per second, lost races, holds that reach Pay; payment success per provider and webhook delay; inbox, outbox and job-queue backlog; time from hold expiry to release; change-to-screen latency; budget used this month.
- **Logs:** structured JSON in CloudWatch, with trace id and no personal data.
- **Synthetics:** canaries on three continents browse, reserve and pay (test mode) against every cell every minute. They also feed the failover health checks.

| SLO | Target |
|---|---|
| Booking availability (§8.1) | 99.99% over 30 days |
| Reserve latency | p95 < 500 ms from every continent |
| Failover-copy lag | < 1 s |
| Read database lag | < 2 s |
| Copy lag of each cell's Redis | < 1 s |
| Sale stored in a second region before the fan is told | p95 < 0.5 s |
| Inbox, outbox and job queues | Oldest entry < 1 min |
| Hold release | Within 5 s of expiry; under 2 min at worst |
| Recovery inside a region (a server, an AZ, a writer, a Redis primary, a cell's services) | < 1 min |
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

- **Quality gate:** the concurrency suite runs two fans for one seat, 500 fans for 100 tickets, double clicks on Reserve and Pay, a Redis failover that loses holds, early, late, duplicate and forged webhooks, expiry during payment, a lost or duplicate timer message, and a refunded late success.
- **Infrastructure:** Terraform for AWS, Helm for services, Argo CD for GitOps deploys to every regional cluster.
- **Releases:** each cell's services one cell at a time, shared services one region at a time, each a canary with automatic rollback; Lambda versions shifted gradually, backward-compatible database changes applied to the read databases before the shards, no deploys during major on-sales.
- **Game days:** AWS Fault Injection Service runs AZ power interruptions, Redis and writer failovers, and the loss of all of a cell's services, monthly in staging and quarterly in production; every cell fails over to its failover region and back once a quarter.
- **Environments:** dev (Docker Compose), staging (two regions) and prod, each in its own AWS account.

---

## 11. Trade-offs & Local Development

### 11.1 Key decisions

| Decision | Gain | Cost |
|---|---|---|
| Independent cells, several per region | Writes happen near the venue; any failure touches a sixth of bookings, not a region; capacity grows by adding cells | More clusters to run; an event can't move to another cell once on sale |
| Writes sharded by event location: each cell's database is the only writer for its events | Exactly one decider per ticket: writable copies in several regions could each sell seat A12 at the same moment and find the clash only after copying. Each shard holds only its events, so it stays small and one on-sale can't slow another; an event never spans shards, so a cart across tiers is one local transaction, never a two-phase commit across regions | A fan far from an event's home region crosses the ocean once on Reserve and Pay (≈ 300 ms) |
| One read database per region, merged from every shard by logical replication | Every region reads every event locally, and lists, search and "my bookings" are single queries with nothing merged in the app | A replication pipeline to run (7 sources into 3 read databases); about a second behind, more under heavy writes; after a region failover, each read database copies the moved shards again, so their events show slightly older data for a few minutes; schema changes must reach the read databases first. Per-shard Aurora copies in every region would avoid the pipeline, but every list across shards would be merged in the app |
| One catalog database for global data, copied into the shard of each event's cell | Admins edit places, venues and seat maps once; booking never reads across databases | A venue edit is copied again to the shards that use it |
| Recover inside the region first; fail over only when that fails | Most failures (a server, an AZ, a writer, a cell's services) end in under a minute, with no data lost and no move between regions | A cell that can't be recovered in place waits about two minutes before it fails over |
| Fail over to the nearest region already running Dhoomdhaam, with reserved capacity | Failover in minutes with nothing to build; no region runs only as a standby, so there is no extra region to pay for, run and drill | Reserved capacity paid for all the time; after a failover, fans near the venue add a round trip to that region (≈ 90–120 ms today, less as regions are added). A standby-only region beside each home region would avoid that, but adds three regions to pay for, run and drill |
| Failover by ARC routing control and write lease | No AWS console or CloudFront change during an outage; a cut-off region can't keep writing | Lease renewal is one more thing to monitor |
| Aurora Global Database for each shard's failover copy, a sale confirmed only once it is there | Managed promotion, 3-AZ storage and sub-second copies; no confirmed sale is lost with a region, without synchronous replication across regions | Confirmation waits for the copy (0.1–0.3 s, hidden in the app's polling); a sale that committed but never reached the copy was never confirmed, and is restored from the provider's records before sales reopen |
| Serverless v2 readers in the read databases | A region's read database costs little when the region is quiet | A cold read database takes a moment to grow during a remote on-sale |
| 1-second edge cache on public queries | Viral browsing never reaches the read databases | Seat maps up to a second staler; live updates cover it |
| Holds taken in the api-gateway | No extra hop or queue on Reserve | The gateway carries the hold script and reaches every cell's Redis |
| Holds in Redis until Pay, claimed in the database at checkout | Reserve takes ~2 ms in the cell, never waits for a database and keeps working through a writer failover; the writer sees only fans who pay; the claim at Pay stays correct even if Redis loses a hold | A hold not yet paid for is lost if Redis loses it in a failover's last second, and its fan picks again; seat history starts at Pay; two systems kept in step by the audit |
| Seat changes appended to a seat stream by the script that makes them, not read from database replication | No seat changes without its message, and screens learn of a hold within 100–350 ms, long before any read database could show it | A change made in the database first (a sale, a release) needs a Redis step after the commit; if that step is lost, the audit repairs it within a minute |
| Each cell's Redis an ElastiCache Global Datastore, copied to every region | Seat streams, seat state and payment status are read in the fan's own region with no feed of our own across oceans; the copies are read-only, so only the active region can grant a hold; holds survive a region failover | Copies must match their primary's size, so they cost as much; promotion across regions is started by the runbook, never automatic; at most two copies, so a fourth region would read the nearest copy across regions; a change waits one copy hop (≈ 50–200 ms) before distant regions see it |
| One Redis per cell, plus rate-limit and Centrifugo Redis per region | A rate-limit or fan-out storm can't slow seat holds, and a cell's Redis failure touches only its events | More clusters |
| Signed waiting-room places | Queue order survives a Redis or region failure | Tokens must be checked on every admission |
| Sync payment start, async webhook confirm | No connection waits on the bank; works for 3-D Secure, wallets, UPI | The app polls; late webhooks need a provider check |
| Webhook inbox per region | A provider is never held up by a cell's failover | One more hop before confirmation |
| Two providers per market | A provider outage costs a minute, not the on-sale | Two integrations, contracts and reconciliations |
| Own identity service; accounts in the one catalog database, with a read-only copy in every region | No per-user identity bill at a million fans a day; one account per e-mail and phone by plain unique keys; sign-in reads locally; tickets are sent with no cross-region lookup | Sign-ups and profile changes cross to us-east-1; sign-in and account security are ours to run; personal data reaches every region |
| Background jobs on Lambda, SQS and EventBridge Scheduler | No servers or workflow engine; scales to zero; nothing to replicate across regions, because every job is re-derived from the database | At-least-once delivery, so every job must be safe to repeat; multi-step state lives in the database |
| Timer message per hold + sweeper every minute | Holds released and fans told within seconds of expiry; a lost timer costs at most a minute | Two paths to the same release, kept identical by the shared seat module |
| 10-min hold, +5 min while paying (at most twice), 3 attempts | Time to pay; a slow bank never loses the seat | A seat can be off sale for up to 20 minutes |
| Centrifugo per region, fed by a seat-feed relay | Ready-made WebSockets with reconnect recovery, SDKs and fallbacks; 100–350 ms worldwide, a few bytes per change | No cross-region federation, so a relay in each region feeds it from that region's Redis copies; Redis Cluster's sharded pub/sub is a paid (PRO) feature. Comparison: [AWS API Gateway WebSockets vs Centrifugo](docs/services/aws-api-websocket-vs-centrifugo.md) |

**Cost.** Production runs at about $76–104k a month with commitments, or $0.06–0.07 per booking. Resilience is roughly $38–49k of the on-demand bill, for 99.99% instead of 99.95%, and about 40% of the bill can't scale down because it must be in place before a failure. Full model, assumptions and cost levers: [COST.md](docs/cost/COST.md).

**Main risks:** a region outage (in-region recovery first, then failover to the nearest running region, drilled every quarter), one writer's limit in a huge on-sale (a dedicated cell, adaptive admission), holds lost with a Redis primary (the claim at Pay; their fans pick again), read databases falling behind (lag alarms; seat maps stay live from the seat feed), a failing provider (secondary provider, hold extensions, refunds), bots (WAF, CAPTCHA, limits) and data corruption (cell-by-cell releases, one-cell restores).

### 11.2 Local development environment

Docker Compose runs the whole system on one machine as a single region with one cell:
- the React app and all services;
- PostgreSQL (a writer, plus a read replica that plays the read database);
- Redis (one instance plays each cell's Redis and its copies, the rate limits and Centrifugo's Redis);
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
