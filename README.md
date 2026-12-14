# Dhoomdhaam (धूमधाम) - Global Event Ticket Booking System Architecture

> *"धूमधाम भइराछ!"* (*Dhoomdhaam vairax!*): what our professor used to say when things were in full swing. That's the feeling of a sold-out show, and the name of this platform.

> A global ticket booking platform for events of every kind (concerts, sports, festivals, theatre) that guarantees **no ticket is ever sold twice**, even when thousands of fans on different continents click "Buy" at the same moment.

| | |
|---|---|
| **Status** | Architecture blueprint v1.5 · 2026-12-14 |
| **Requirements** | [REQUIREMENTS.md](docs/requirements/REQUIREMENTS.md) |
| **Cost** | [COST.md](docs/cost/COST.md) |
| **Database** | [DATABASE-DESIGN.md](docs/database/DATABASE-DESIGN.md): data flow and schema |
| **Redis** | [REDIS-DESIGN.md](docs/redis/REDIS-DESIGN.md): holds, failover copies, and MSK-fed regional seat caches |
| **Service designs** | [api-gateway](docs/services/api-gateway.md) · [payment-service](docs/services/payment-service.md) · [worker-service](docs/services/worker-service.md) · [websocket-service](docs/services/websocket-service.md) |
| **Platform** | AWS, three regions × 3 Availability Zones (AZs), cells inside each region, Amazon EKS, Aurora PostgreSQL (a write shard per cell, a read database per region, separate Catalog and Identity databases), Amazon MSK (Kafka) + Debezium for buffered CDC and global seat-stream fan-out, ElastiCache for Redis (per-cell Global Datastore to its failover region + regional seat-cache Redis), AWS Lambda with SQS and EventBridge Scheduler |

**Contents:** [1. Summary](#1-executive-summary--architectural-vision) · [2. Requirements](#2-how-the-architecture-meets-the-requirements) · [3. Architecture & flows](#3-high-level-architecture) · [4. Services](#4-services) · [5. Data](#5-data--double-booking) · [6. Integration](#6-integration) · [7. Security](#7-security--compliance) · [8. Reliability](#8-reliability--performance) · [9. Observability](#9-observability) · [10. CI/CD](#10-cicd--deployment) · [11. Trade-offs](#11-trade-offs--local-development)

---
## 1. Executive Summary & Architectural Vision

When a major concert goes on sale, tens of thousands of fans from around the world click "Buy" in the exact same second—all competing for a few thousand seats. Dhoomdhaam is built to do three things under that pressure: **sell every seat exactly once, keep the line fair, and never go down.**

Here is how the system works from the moment a fan opens the app to the moment they get their ticket:

1. **One regional home per event, scaled with extra servers on demand.**
   Every event is assigned to the region nearest its venue (Americas, Europe, or Asia). Each region runs one self-contained booking hub—its own database, fast in-memory cache (Redis), and booking servers. When traffic spikes, AWS automatically adds more servers inside that region (horizontal scaling in EKS) instead of splitting the region's data across multiple databases.
2. **Fast local browsing for everyone, everywhere.**
   Most traffic is fans browsing events and viewing seat maps, not buying. Every region keeps a full, up-to-date read-only copy of *all* global events, powered by multiple auto-scaling read databases (Aurora Serverless v2). A fan in Mumbai browsing a New York concert reads from Mumbai in milliseconds—never slowing down New York's checkout database.
3. **Instant seat holds in memory; permanent sales in the database.**
   Clicking "Reserve" never touches the main database. Instead, a single atomic check in the event's regional Redis locks the chosen seats for 10 minutes in ~2 milliseconds. Whoever clicks first wins; everyone else immediately sees "Just taken" along with nearby open seats. The main database is only written when the fan actually clicks "Pay."
4. **Live seat maps worldwide in under a second.**
   The exact moment a seat is held, sold, or released, that change is streamed globally (via Amazon MSK) to every region's local WebSocket servers. Fans on every continent see seats turn grey or green on their screens within ~100–350 milliseconds.
5. **Fast checkout without waiting on the bank.**
   Clicking "Pay" starts the transaction and hands off card, UPI, or wallet verification to the payment provider in a few hundred milliseconds. Once the payment provider sends a signed confirmation, the sale is locked permanently in the database and copied to a second region before the fan sees "Confirmed"—guaranteeing no confirmed ticket is ever lost.
6. **Automatic recovery from any failure.**
   If a server, data center, or database fails, healthy backups in the same region take over in under a minute. If an entire AWS region goes offline, automated health checks move that region's booking hub to the nearest healthy region in about 6 minutes—preserving every confirmed sale and almost every active seat hold.

---

## 2. How the Architecture Meets the Requirements

| Requirement | How Dhoomdhaam Handles It | See |
|---|---|---|
| **No double-booking** | Every event has only **one** region allowed to lock and sell its seats. When two fans click the same seat at the exact same millisecond—even from different continents—both requests go to that event's Redis, which grants the lock to the first arrival and rejects the second. At payment, the database double-checks that the seat is still free before marking it sold. | [§5.2](#52-preventing-double-booking) |
| **Book several tiers at once** | A fan's cart (for example, 2 VIP + 2 General Admission seats) is held all-or-nothing in a single step for 10 minutes. Because an entire event lives in one database, paying for all tiers happens in one single transaction. | [§3.5](#35-key-flows) |
| **Live seat counts & availability** | Fans load event details and seat counts from their nearest region's read database and local cache in milliseconds. Once on the page, live WebSockets push every seat change to their screen as it happens. | [§3.5](#35-key-flows) |
| **Unpaid tickets return to sale** | Holds automatically expire after 10 minutes (extended by 5 minutes, up to twice, if a bank payment is still processing) or after 3 failed payment attempts. Expired seats become bookable again the exact second time runs out, and background timers clean up and broadcast the seat as available again within seconds. | [§3.5](#35-key-flows) |
| **Fair on-sales** | High-demand events use a digital waiting room per event. Early arrivals receive a tamper-proof queue position token (so refreshes or server restarts never lose their place), and fans are admitted at a steady pace that keeps checkout fast and protects smaller events in the same region. | [§3.5](#35-key-flows) |
| **Clean, functional UI** | A single React web app handles browsing, interactive seat maps, tier selection, live 10-minute hold countdowns, waiting rooms, embedded payment checkout, and "My Bookings." | [§4](#4-services) |
| **99.99% availability** | Browsing and booking run on separate auto-scaling server pools, and new code rolls out gradually (5% canary traffic first) so bad updates are caught automatically. Single server or data-center failures recover in under 1 minute; a full regional outage fails over automatically in ~6 minutes—keeping total downtime under 4.3 minutes per month. | [§3.3](#33-zones-regions-and-failover), [§8.1](#81-availability) |
| **1M daily users, 50k concurrent** | Global edge caching (CloudFront), multiple auto-scaling read databases per region, and horizontal EKS server scaling absorb browsing spikes. Redis handles the rush of seat clicks, while waiting rooms and connection pooling (RDS Proxy) keep the checkout database smooth and steady. User sign-ups run in their own separate database so login spikes never slow down event browsing. | [§8.2](#82-scale) |
| **Fast booking (p95 < 500 ms)** | Reserving a seat takes one fast trip to the event's region (~90–300 ms worldwide) with no database write. Starting payment takes ~240–450 ms, and checking payment status happens locally in ~45 ms. | [§8.3](#83-latency) |
| **No confirmed sale lost** | Every confirmed ticket is saved across three separate data centers locally *and* verified to have reached a backup region before the fan is shown "Confirmed." If an entire region fails mid-checkout, any in-flight payments are automatically reconciled with the payment provider before sales reopen. | [§8.4](#84-backups-and-disaster-recovery) |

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
    USCELL["Cells us-1, us-2<br/>(per-cell api-gateway, payment-service, worker)"]
    USRG["Regional read-gateway + WS"]
    USRD[("Cell Redis: us-1, us-2<br/>Failover Redis: eu-1, eu-2<br/>+ Regional seat-cache Redis")]
    USW[("Write shards: us-1, us-2<br/>Failover copies: eu-1, eu-2")]
    USR[("Read database<br/>every shard")]
    USCELL -->|"holds, seat streams"| USRD
    USCELL -->|"Pay, webhooks"| USW
    USRG -->|"queries, seat state"| USR & USRD
  end
  subgraph EUC["eu-central-1 · home of cells eu-1, eu-2"]
    EUCELL["Cells eu-1, eu-2<br/>(per-cell api-gateway, payment-service, worker)"]
    EURG["Regional read-gateway + WS"]
    EURD[("Cell Redis: eu-1, eu-2<br/>Failover Redis: us-1, us-2, ap-1, ap-2<br/>+ Regional seat-cache Redis")]
    EUW[("Write shards: eu-1, eu-2<br/>Failover copies: us-1, us-2, ap-1, ap-2")]
    EUR[("Read database<br/>every shard")]
    EUCELL -->|"holds, seat streams"| EURD
    EUCELL -->|"Pay, webhooks"| EUW
    EURG -->|"queries, seat state"| EUR & EURD
  end
  subgraph APS["ap-south-1 · home of cells ap-1, ap-2"]
    APCELL["Cells ap-1, ap-2<br/>(per-cell api-gateway, payment-service, worker)"]
    APRG["Regional read-gateway + WS"]
    APRD[("Cell Redis: ap-1, ap-2<br/>+ Regional seat-cache Redis")]
    APW[("Write shards: ap-1, ap-2")]
    APR[("Read database<br/>every shard")]
    APCELL -->|"holds, seat streams"| APRD
    APCELL -->|"Pay, webhooks"| APW
    APRG -->|"queries, seat state"| APR & APRD
  end

  MSK(["Amazon MSK (Kafka) + Debezium<br/>buffered DB CDC + global seat-stream fan-out"])
  GDS(["ElastiCache Global Datastore<br/>each cell's Redis copied to its failover region only, under 1 s"])
  CF -->|"Reserve, Pay for Concert X (cell us-1)<br/>from any country"| USCELL
  CF -->|"browse queries from fans in Asia"| APRG
  GA -->|"nearest region"| APRG
  USW <-->|"Aurora Global Database:<br/>each shard to its failover region, under 1 s"| EUW
  APW -->|"under 1 s"| EUW
  USW & EUW & APW -.->|"Debezium CDC"| MSK
  USRD & EURD & APRD -.->|"seat-stream deltas"| MSK
  MSK -.->|"replicated offsets"| USR & EUR & APR
  MSK -.->|"seat cache + WS"| USRD & EURD & APRD
  USRD & EURD & APRD -.- GDS
```

- **Cells and shards.** Each region runs two or more cells and adds more as volume grows. catalog-service places each event in a cell of the region nearest its venue (the Americas in us-east-1, Europe and Africa in eu-central-1, Asia and Oceania in ap-south-1); an event expected to draw a mega on-sale gets a cell of its own. A cell's database is the **write shard** for its events and holds only them. What a cell contains, and how its data reaches every region: [§3.2](#32-cells-write-shards-and-read-databases). How it survives failures, and where it moves if its region is lost: [§3.3](#33-zones-regions-and-failover).
- **Routing.** Every event URL and booking call names the event's cell, and so its shard (for example `/events/us-1/…`), so CloudFront Functions route directly to that cell's **api-gateway** without a lookup. Non-cell public browsing, search, "my bookings", and webhook intake route to the nearest region's thin **read-gateway**. Each cell has a name in Route 53 that points at its active region; Amazon Application Recovery Controller (ARC) flips it during a failover. A region writes to a cell only while it holds that cell's **write lease**, read from ARC.
- **Users.** Dhoomdhaam's own identity service signs fans up and in using a dedicated **Identity database** (separated from the Catalog database so sign-up spikes never impact catalog operations). A fan's account is written once in the Identity database writer in us-east-1, and every region signs fans in from its own Aurora Global Database read-only copy; shards name the fan only by the id in the signed session token, which every region checks locally ([database design §3.7](docs/database/DATABASE-DESIGN.md#37-users)).

| Request | Served by | Fan in Mumbai, event in New York |
|---|---|---|
| App files, images | Nearest CloudFront edge | 10–20 ms |
| Public queries: event page, seat map, counts | Nearest edge (1 s cache), else the nearest region's `read-gateway`, read database and regional seat-cache Redis | 10–50 ms |
| My bookings | Nearest region's `read-gateway` and read database | 20–50 ms |
| Reserve, Pay | The event's cell (`api-gateway` → `payment-service`), in its active region; the request crosses the ocean once | ≈ 300 ms |
| Payment status polls | Nearest region's `read-gateway` and regional seat-cache Redis | 20–50 ms |
| Payment provider webhooks | Nearest region's `read-gateway`: stored in its inbox, then forwarded to the payment's cell | — |
| Live updates | Nearest region's `websocket-service`, fed via MSK from the cell's seat stream | 100–350 ms after the change |

### 3.2 Cells, write shards and read databases

Writes are **sharded by event location**, and **every region reads all the data**: each event is written in one place, its cell's database, and every region's read database holds every event.

| Term | Meaning |
|---|---|
| **Event** | A concert, match, festival or show that tickets are sold for |
| **Cell** | AWS's term for a self-contained, independently scaled copy of an application stack, built to limit how far a failure spreads (its blast radius). A Dhoomdhaam cell is a complete copy of the booking back end: its own **api-gateway**, Aurora database (its write shard), Redis, payment-service and job functions. It sells the tickets of the events assigned to it, and an event stays in one cell for life |
| **Write shard** | A cell's Aurora database: the only place its events' tickets, bookings and payments are written, and it holds nothing else. One event never spans shards |
| **Supercell** | The regional shared tier that sits alongside the region's cells: `read-gateway`, `websocket-service`, `catalog-service`, `identity-service`, `notification-service`, the regional read database, and the regional seat-cache Redis. **Booking `api-gateway` is not part of the supercell**—it lives strictly inside each cell |
| **Cell router** | The thin layer that sends each request to its cell: CloudFront Functions read the cell from the request path, and the cell's Route 53 name, switched by ARC, points at its active region |
| **Home region** | The region a cell runs in, nearest the venues of its events |
| **Active region** | Where the cell runs now: its home region, or its failover region after a failover. Only the active region holds the cell's write lease |
| **Read database** | One per region: an Aurora PostgreSQL cluster that holds every shard's data, the catalog, and public user profiles, merged from **Amazon MSK (Kafka)** via Debezium CDC and typically about a second behind. Every query in the region reads it |
| **Cell's Redis** | The cell's ElastiCache Global Datastore: a read/write primary in its active region and **one** read-only copy in its failover region, under a second behind (staying within AWS's 3-region limit and avoiding quadratic cluster costs). It holds the cell's holds, seat state, GA pools, waiting room, and authoritative seat stream ([Redis design](docs/redis/REDIS-DESIGN.md)) |
| **Regional seat-cache Redis** | One shared Redis cluster per region (not a Global Datastore), populated from every cell's seat stream and payment-status updates via **Amazon MSK**. Serves local seat-map snapshots, payment-status polls, and Centrifugo WebSockets—scaling cleanly to any number of future AWS regions |
| **Failover copy** | The cell's database in its failover region, kept under a second behind by Aurora Global Database. It serves **no application queries**: a background LSN poller on the active writer confirms replication durability, and the copy is promoted if the home region is lost |
| **Failover region** | The nearest other region where Dhoomdhaam is running. If the home region is lost, it promotes the cell's failover copy and takes over the cell ([§3.3](#33-zones-regions-and-failover)) |

How the database of one cell, us-1, reaches every region:

```mermaid
flowchart LR
  subgraph USE["us-east-1 · home region of us-1"]
    W[("us-1 writer<br/>+ 100 ms LSN poller")] -->|"same cluster, milliseconds"| R[("us-1 readers<br/>in the other AZs")]
    DBZ["Debezium connector<br/>(1 slot, capped WAL)"]
    RU[("Read database")]
    W -.-> DBZ
  end
  subgraph EUC["eu-central-1 · failover region of us-1"]
    C1[("us-1 failover copy<br/>zero app queries;<br/>promoted if us-east-1 is lost")]
    RE[("Read database")]
  end
  subgraph APS["ap-south-1"]
    RA[("Read database")]
  end
  MSK(["Amazon MSK (Kafka)<br/>replicated CDC topics"])
  ANY["Pay and payment confirmations<br/>for a us-1 event, from any country"] --> W
  W -->|"Aurora Global Database, under 1 s"| C1
  DBZ -.->|"CDC events"| MSK
  MSK -.->|"about 1 s"| RU & RE & RA
  BUS["Browsing in the Americas"] -->|"queries"| RU
  BEU["Browsing in Europe"] -->|"queries"| RE
  BAP["Browsing in Asia"] -->|"queries"| RA
```

Every cell's database is copied the same way: **each region's read database holds every shard** (consumed from MSK), and each shard has one failover copy, in the nearest other region.

| Region | Write shards (the cells it runs) | Failover copies it keeps | Read database |
|---|---|---|---|
| us-east-1 | us-1, us-2, Catalog DB, and Identity DB | eu-1, eu-2 | Every shard, Catalog, and public user profiles |
| eu-central-1 | eu-1, eu-2 | us-1, us-2, ap-1, ap-2, Catalog DB, and Identity DB (read at sign-in) | Every shard, Catalog, and public user profiles |
| ap-south-1 | ap-1, ap-2 | Read-only copies of Catalog DB and Identity DB (read at sign-in) | Every shard, Catalog, and public user profiles |

- **Writes go to the event's shard.** Pay and payment confirmations for an event are written only by its cell's database writer, in the cell's active region, whichever country the fan is in. Reserve writes no database at all: a hold lives in the cell's Redis until the fan pays ([§3.5](#35-key-flows)). A distant fan's request crosses the ocean once (≈ 300 ms). No region ever holds a second writable copy of a shard ([§11](#111-key-decisions)).
- **Reads stay local, in one database—protected by buffered CDC.** Every query (event pages, the event list, search, counts, "my bookings") reads the nearest region's read database. Each write shard runs a single Debezium CDC connector into **Amazon MSK**, with `max_slot_wal_keep_size` capped strictly on PostgreSQL. Because the 3 regional read databases consume from MSK offsets rather than holding direct replication slots on the write shards, a lagging read database can never bloat a writer's WAL disk, and a failover never triggers 3 simultaneous `INITIAL SYNC` table dumps against a newly promoted writer.
- **Merging is safe by design.** Every key is a UUIDv7 made by the app, so rows from different shards never collide. Each shard publishes only the tables it owns; the catalog rows it keeps for its own joins reach the read database once, from the Catalog database. Read databases are read-only to the app, and schema changes reach them before the shards.
- **Redis decouples failover from global fan-out.** Each cell's Redis is an ElastiCache Global Datastore between only its active region and its single failover region (2 regions total), preserving live holds on failover. Seat-stream deltas and payment-status updates are relayed from the cell's Redis to **Amazon MSK** and applied to each region's shared **regional seat-cache Redis** and Centrifugo cluster—allowing Dhoomdhaam to expand to 4+ regions without hitting AWS's 3-region Global Datastore limit or paying for `N cells × M regions` full-sized clusters ([Redis design](docs/redis/REDIS-DESIGN.md)).
- **Read databases show, the writer decides.** A read database can be a second or two behind, so it shapes what fans *see*, never who gets a seat: every hold is decided by the cell's Redis and every sale by its writer ([§5.2](#52-preventing-double-booking)).
- **Catalog and Identity are separated.** Places, venues, seat maps, performers and genres live in the **Catalog database**; user accounts, credentials and refresh tokens live in a separate **Identity database**. Both run as Aurora Global Databases with their writers in us-east-1 and read-only copies in eu-central-1 (failover) and ap-south-1. Separating them ensures a regional sign-up surge before a mega on-sale never slows admin catalog operations. When an event is placed in a cell, the venue and seat map it uses are copied into that cell's shard, so booking never reads across databases.

Across regions, each job is done by one service:

| Across regions | Done by |
|---|---|
| Copy each shard, Catalog DB, and Identity DB to its failover region | Aurora Global Database: storage-level replication, under 1 s |
| Merge every shard, Catalog, and public user profiles into each region's read database | Debezium CDC → Amazon MSK (Kafka with MirrorMaker 2 across regions) → regional read-database sink, about a second behind |
| Copy each cell's Redis (holds) to its single failover region | ElastiCache Global Datastore (2 regions per cell): under 1 s |
| Fan out seat streams and payment status to every region's seat-cache Redis and WebSockets | Cell seat-stream relay → Amazon MSK → regional seat-cache Redis and Centrifugo |
| Send page loads, queries, Reserve and Pay to the right region and cell | CloudFront Functions, Route 53 and ARC |
| Connect each device's WebSocket to the nearest healthy region | Global Accelerator: it routes connections and copies no data |
| Carry forwarded webhooks and MSK replication between regions | AWS Cloud WAN private links |
| Keep each cell's secrets in its failover region | Secrets Manager replication |

### 3.3 Zones, regions and failover

Dhoomdhaam runs in three regions, each over 3 Availability Zones (AZs). Each cell is **active in one region at a time**, its home region, with one database writer and every part spread over the region's 3 AZs. A failure is handled at the smallest level that can absorb it:

| What fails | What takes over | Booking for the cell's events |
|---|---|---|
| A pod, a node or a whole AZ | The other AZs: each region runs enough to lose one AZ without scaling. Kubernetes restarts pods in seconds, and Karpenter adds nodes in about a minute | Continues; requests in flight are retried |
| The cell's Aurora writer | A reader in another AZ is promoted; no committed data is lost | Reserve continues in Redis; payments pause < 30 s |
| A primary node of the cell's Redis | A replica in another AZ is promoted in seconds. Holds taken in its last moment may be lost: those fans pick again, and the claim at Pay stops any seat being sold twice | Reserve pauses a few seconds |
| All of the cell's services | Recreated in the same region: a bad release is rolled back automatically, and anything else lost is re-applied from Git by Argo CD, with images already in the region. The data stays in Aurora and Redis | Back in about a minute |
| The whole home region | Automated synthetic quorum triggers failover to the cell's **failover region**, which promotes its failover copy of the cell's database and its failover copy of the cell's Redis, and takes the cell's requests, writes included | Pauses ~6 min, then runs from the failover region |

A cell that is still down two minutes after a failure (for example, because its region's cluster or database service is impaired) fails over the same way, even if the rest of its region is up. Bad data and bad releases are the exception: a failover would carry them along, so they are rolled back or restored inside the region ([§8.4](#84-backups-and-disaster-recovery)).

**Failover region.** A cell's failover region is the nearest other region where Dhoomdhaam is running; no region runs only as a standby. That region already serves its own cells and fans, has a read database with every shard's data, and keeps the cell's failover copy and a full-size failover copy of the cell's Redis ([§3.2](#32-cells-write-shards-and-read-databases)). It also keeps the cell's services (`api-gateway`, `payment-service`, `worker-service`) running at small size, idle until it holds the cell's write lease, with capacity reserved to run them at full size.

| Home region (its cells) | Failover region | Added round trip for fans near the venue |
|---|---|---|
| us-east-1 (us-1, us-2) | eu-central-1 | ≈ 90 ms |
| eu-central-1 (eu-1, eu-2) | us-east-1 | ≈ 90 ms |
| ap-south-1 (ap-1, ap-2) | eu-central-1 | ≈ 130–160 ms (offloaded to ap-southeast-1 when Singapore launches) |

Because `eu-central-1` currently holds failover copies for both `us-east-1` and `ap-south-1`, it maintains isolated reserved capacity pools and separate MSK partitions per source region. Adding `ap-southeast-1` (Singapore) is the first planned regional expansion to offload `ap-south-1` failover and cut Mumbai failover latency to ~60 ms. Both the Catalog DB and Identity DB follow the same failover rule (us-east-1 → eu-central-1). If a failover region is impaired too, the next nearest takes over, more slowly, because it has no capacity reserved for the cell.

**Confirmed in two regions (via background LSN poller).** A sale is confirmed to the fan only once it is also stored in the cell's failover copy, typically 0.1–0.3 s after it commits, so losing the home region never loses a sale a fan was told about. Rather than querying the remote failover copy on every sale (which would exhaust connections during lag spikes), a lightweight **background LSN poller** in each cell reads `aurora_global_db_status` on the local writer every 100 ms and releases all pending payment confirmations whose commit LSN is <= the failover copy's durable LSN. The failover copy itself serves zero application queries. If replication to the failover copy stalls beyond a few seconds (its region is impaired, or the cell already runs there after a failover), durability falls back to confirming that the event has been acknowledged by the cross-region MSK cluster in the next nearest region.

**Example: the region of a Mumbai concert is lost.** The concert is in cell ap-1, so its holds are taken and its sales written in ap-south-1, whichever country the fan is in.

1. **Browsing moves at once.** CloudFront and Global Accelerator send the region's fans to the nearest healthy region, whose read database already holds every event.
2. **The cells move automatically in about 6 minutes.** Once 3 out of 3 external synthetic probes and ARC health checks confirm ap-south-1 is unreachable for 120 seconds, ARC moves ap-1's write lease to eu-central-1 (ap-2 moves the same way), the failover copy there becomes the writer, the failover copy of ap-1's Redis there becomes its primary, its cell services (`api-gateway`, `payment-service`, `worker-service`) scale to full size on the reserved capacity, and its Route 53 name points there. Every sale confirmed before the loss is already in that copy, and so is almost every hold: only holds taken in the last second before the loss are gone, and those fans pick their seats again. Debezium resumes from the promoted writer into MSK, and the regional read databases keep consuming from MSK offsets without triggering `INITIAL SYNC` table dumps. Fans in Mumbai keep booking, with one extra round trip to Frankfurt (Reserve ≈ 230 ms instead of ≈ 90 ms).
3. **The home region is rebuilt.** When AWS restores ap-south-1, Terraform and Argo CD recreate from Git whatever it lost, Aurora Global Database brings ap-1's old database back as its failover copy, and Global Datastore its Redis as a failover copy; both catch up with the new primary.
4. **The cells move back** in a planned switchover at a quiet time, never during an on-sale, with no data lost; writes pause for a minute or two ([§8.4](#84-backups-and-disaster-recovery)).

### 3.4 Inside a region

```mermaid
flowchart LR
  CF["CloudFront"] -->|"browse, my bookings, webhooks"| RGW["read-gateway<br/>(regional supercell)"]
  CF -->|"cell paths: /events/{cell}/..."| GW
  GA["Global Accelerator"] --> WS["websocket-service<br/>Centrifugo + MSK consumer"]
  RGW <--> RL[("Regional Redis<br/>rate limits")]
  RGW -->|"webhooks"| INB[("Webhook inbox<br/>SQS")]
  RGW --> CAT["catalog-service"]
  RGW --> IDN["identity-service"]
  RGW -->|"queries"| RDB[("Read database<br/>every shard + catalog")]
  RGW -->|"snapshots, payment status"| SC[("Regional seat-cache Redis<br/>fed by MSK")]
  WS -->|"live seat updates"| SC

  subgraph CELL["Cell (one of several in the region — fully isolated)"]
    GW["api-gateway<br/>(per-cell: Reserve, Pay, waiting room)"]
    BR[("Cell's Redis primary<br/>holds, seat state, seat streams,<br/>pools, waiting room, payment status")]
    W[("Aurora writer: write shard<br/>+ outbox + 100 ms LSN poller")]
    PAY["payment-service"]
    WK["worker-service<br/>Lambda functions"]
    Q[("SQS<br/>hold timers, jobs")]
    GW <-->|"Reserve: one script"| BR
    GW -->|"timer message"| Q
    GW -->|"Pay"| PAY
    PAY -->|"checkout, sale"| W
    PAY --> BR
    PAY -->|"jobs"| Q
    Q --> WK
    WK -->|"free unpaid seats, outbox"| W
    WK -->|"checks, refunds"| PAY
    WK --> BR
  end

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
  CAT -->|"events, with copies of<br/>their venue and seat map"| W
  CAT --> CDB[("Catalog database<br/>writer in us-east-1,<br/>read-only copy per region")]
  IDN --> IDB[("Identity database<br/>writer in us-east-1,<br/>read-only copy per region")]
```

Only the per-cell **api-gateway**, the regional **read-gateway**, and the **websocket-service** are public. Everything else sits in private subnets.

| Tier | AWS service | Setup in every region |
|---|---|---|
| Services (Per Cell) | Amazon EKS | **api-gateway**, **payment-service**, and cell relays—fully isolated per cell so a flash sale in one cell never impacts another. Each cell also runs a small warm copy in its failover region with capacity reserved for full size. Sized to lose one AZ without scaling; Horizontal Pod Autoscaler and Karpenter add room above that |
| Services (Supercell) | Amazon EKS | Shared by the region: **read-gateway** (browse queries, payment-status polls, webhook inbox intake), **websocket-service**, **catalog-service**, **identity-service**, and **notification-service** |
| WebSockets | Centrifugo (open source) on EKS + Network Load Balancer + Global Accelerator | A Centrifugo cluster with its own Redis, fed by a regional consumer reading every cell's seat-stream topic from **Amazon MSK** and batching updates; scaled on open connections |
| Database | Aurora PostgreSQL + RDS Proxy | Per cell, its write shard: 1 writer + 2 readers over 3 AZs, and a failover copy with a writer-sized instance in its failover region (Aurora Global Database, zero app queries). Per region, one read database: an Aurora cluster fed by MSK CDC consumers, with Serverless v2 readers over 3 AZs that grow with local reads. Separate **Catalog DB** and **Identity DB**: writers and readers in us-east-1, with read-only Global Database copies in eu-central-1 (failover) and ap-south-1 |
| Streaming & CDC | Amazon MSK (Kafka) + Debezium | One Debezium connector per write shard (with `max_slot_wal_keep_size` capped on PostgreSQL) and one seat-stream relay per cell publishing into MSK, replicated cross-region via MirrorMaker 2 to feed every region's read database, seat-cache Redis, and Centrifugo |
| Redis | ElastiCache for Redis | Per cell: one Global Datastore in cluster mode with its primary in the cell's active region and **one** read-only copy of the same size in its failover region. Per region: one shared **seat-cache Redis** (fed by MSK), a rate-limit Redis, and Centrifugo's Redis. All multi-AZ, with a replica for every primary |
| Background jobs | AWS Lambda + SQS + EventBridge Scheduler | Per cell: the worker-service functions, queues for hold timers, tickets and refunds (each with a dead-letter queue), and schedules for the sweeper, outbox relay and audit, in its home and failover regions. They act only in the region holding the cell's write lease |
| Webhooks | Amazon SQS | One inbox per region, written by `read-gateway` and forwarded to the payment's cell |
| Routing | CloudFront Functions + Route 53 + ARC | Cell paths routed to the cell's `api-gateway`; browse/auth/webhook paths routed to the nearest region's `read-gateway`; cell name → active region; write leases |
| Identity | Dhoomdhaam's `identity-service` on EKS + AWS KMS | Accounts in the dedicated **Identity database**, read from its copy in every region; session tokens signed with a multi-region key and checked in every region; pre-registration / rate-limited sign-up queueing before mega on-sales |
| Network | AWS Cloud WAN | Private links between regions for webhook forwarding and MSK MirrorMaker 2 replication |

### 3.5 Key flows

**Reserve and pay (happy path):**

```mermaid
sequenceDiagram
  autonumber
  participant UI as React app
  participant GW as Cell api-gateway
  participant PAY as Cell payment-service
  participant PSP as Payment provider
  participant MSK as Amazon MSK
  participant WS as Regional websocket-service
  UI->>GW: Reserve seats (idempotency key)
  Note over GW: One Redis script in the event's cell:<br/>hold every seat for 10 min, all or nothing,<br/>and append "held" to the seat stream,<br/>then a 10-min SQS timer message
  GW-->>UI: held for 10 minutes
  GW-)MSK: "held" (relayed from cell seat stream)
  MSK-)WS: fan-out to every region's seat-cache Redis + WS
  UI->>GW: Pay (idempotency key)
  GW->>PAY: forward inside the event's cell
  Note over PAY: one transaction: claim the seats,<br/>booking HELD, payment INITIATED
  PAY->>PSP: create payment
  PAY-->>UI: PROCESSING + client secret
  UI->>PSP: complete in provider SDK (3-D Secure, wallet, UPI)
  PSP->>PAY: signed webhook → regional inbox → cell payment-service
  Note over PAY: one transaction: payment SUCCEEDED,<br/>seats SOLD, booking CONFIRMED, "send tickets" job,<br/>then wait for 100 ms LSN poller (failover copy durable)
  PAY-)MSK: "sold" + payment status (relayed from cell Redis)
  MSK-)WS: fan-out to every region
  UI->>WS: poll payment status (regional read-gateway → seat-cache Redis)
  WS-->>UI: SUCCEEDED, show tickets
```

**Life of a seat:**

```mermaid
stateDiagram-v2
  [*] --> AVAILABLE
  AVAILABLE --> HELD: Reserve, 10 minutes, in Redis only
  HELD --> HELD: claimed in the database at Pay, +5 minutes if still paying at expiry (at most twice; new 5-min SQS timer each time)
  HELD --> SOLD: webhook confirms payment
  HELD --> AVAILABLE: expired unpaid, or 3rd failed payment
  SOLD --> [*]
```

**Every flow at a glance:**

| Flow | What happens | Full design |
|---|---|---|
| **Browse** | Public queries are served from the nearest edge's 1-second cache, else the nearest region's `read-gateway` and read database, which holds every event. The app opens one WebSocket to the nearest region and gets a snapshot of held and sold seats from that region's shared seat-cache Redis, then only the seats that change | [websocket-service](docs/services/websocket-service.md) |
| **Waiting room** | Switches on for a scheduled hot on-sale, or by itself when demand passes what the cell can take. Fans queue in the event's cell with a random place for early arrivals, held as a signed token by the app. Admissions follow the writer's health and need a signed token for Reserve | [api-gateway §7](docs/services/api-gateway.md#7-waiting-room) |
| **Reserve** | The button is disabled while the request runs. Rate limit → one Redis script in the event's cell's `api-gateway` checks the idempotency key and the fan's limits and holds every chosen seat for 10 minutes, all or nothing, in about 2 ms, and appends "held" with its expiry time to the event's seat stream in the same step; nothing is written to the database → a 10-minute delayed SQS timer message is queued. If any seat is already taken, nothing is held and the fan gets "just taken" (HTTP 409) with the nearest free seats | [api-gateway §4](docs/services/api-gateway.md#4-reserve-flow) |
| **Pay** | Repeat check on the idempotency key → the hold is checked in Redis → one transaction in the cell's writer claims its seats if still free, creates the booking `HELD` and records the payment `INITIATED` → created at the market's provider (the secondary if the primary is down), outside any transaction → `PROCESSING` → client secret returned. The fan completes the payment in the provider's SDK | [payment-service §3](docs/services/payment-service.md#3-pay-flow-started-synchronously-confirmed-asynchronously) |
| **Confirm** | The regional `read-gateway` checks the webhook's signature, stores it in its region's inbox and answers at once → it is forwarded to the payment's cell and recorded once → one transaction: payment `SUCCEEDED`, seats `SOLD`, booking `CONFIRMED`, "send tickets" job → once the cell's 100 ms background LSN poller confirms the commit LSN has reached the failover copy (typically 0.1–0.3 s), one Redis script writes the status, marks the seats sold and appends "sold" to the seat stream (fanned out via MSK). The app polls its own region's `read-gateway` (reading regional seat-cache Redis) every 1.5–3 s; if no webhook arrives within 15 s, payment-service asks the provider | [payment-service §3](docs/services/payment-service.md#3-pay-flow-started-synchronously-confirmed-asynchronously) |
| **Payment fails** | Each failure uses one of 3 attempts. The third frees the seats in the same transaction → "freed" is published → the fan starts again | [payment-service](docs/services/payment-service.md#attempts-and-freeing-seats) |
| **Hold expires** | A hold not yet paid for counts as free in Redis from its expiry time, so the seat is free to every Reserve at once, and screens grey it back in from their own timers. Within seconds, the worker-service's timer (an SQS message delayed to the expiry) checks the current `expires_at` in Redis/DB and clears what is left: a hold that never reached Pay only in Redis; one that did is freed in the database and recorded in seat history. Then "freed" is appended to the seat stream (Redis announces nothing by itself) and fanned out via MSK. Because SQS `DelaySeconds` caps at 15 minutes (900 s), each 5-minute payment extension (at most twice, up to 20 min total) updates `expires_at` and enqueues a **new** 5-minute delayed SQS message; earlier stale timer messages see the newer `expires_at` and exit safely. A sweeper every minute catches anything missed | [worker-service §3](docs/services/worker-service.md#3-hold-expiry-freeing-seats-that-were-not-paid) |
| **Late success** | A payment that succeeds after its hold was freed → `REQUIRES_REFUND` → refund job → `REFUNDED`, and the fan is e-mailed | [worker-service §5](docs/services/worker-service.md#5-follow-ups) |
| **New event** | An admin creates it from the catalog's venues and seat maps → catalog-service places it in a cell of the venue's region and copies the venue and seat map into that cell's shard; the event's URLs name the cell | [Database design §6](docs/database/DATABASE-DESIGN.md#7-admin-building-a-seat-plan) |
| **Cell failover** | When multi-region synthetic quorum confirms the home region is lost: fence it automatically → promote the cell's failover copy in the nearest region running Dhoomdhaam → promote its failover copy of the cell's Redis, which keeps almost every hold, and correct it from the database → point the cell's name there → reconcile with the provider → resume, in about 6 minutes. Debezium resumes from the new writer into MSK, and read databases keep consuming offsets without `INITIAL SYNC` storms. The cell moves back in a planned switchover once its home region is rebuilt | [§3.3](#33-zones-regions-and-failover), [§8.4](#84-backups-and-disaster-recovery) |

---

## 4. Services

| Component | Role | Design |
|---|---|---|
| **web-app** (React, TypeScript) | Event page, live seat map, picker, hold countdown, checkout in the provider's components, waiting room, my bookings | — |
| **api-gateway** (Node.js, tRPC, **one per cell**) | The cell's public booking API: auth token verification, cell rate limits, idempotency, waiting room, Reserve (runs the hold script against the cell's Redis), and forwarding Pay to the cell's `payment-service`. Isolated per cell so a flash sale never affects neighbor cells | [api-gateway.md](docs/services/api-gateway.md) |
| **read-gateway** (Node.js, tRPC, shared per region) | Thin regional ingress for non-cell traffic: public browse queries and "my bookings" (from the region's read database), seat-map snapshots and payment-status polls (from the regional seat-cache Redis), auth routes (to `identity-service`), and payment provider webhook intake (signature check → regional SQS inbox) | [api-gateway.md](docs/services/api-gateway.md) |
| **payment-service** (Node.js, **one per cell**) | Owns checkout and payments: when the fan pays, claims the held seats in the cell's database, then starts the payment with the market's primary or secondary provider; confirms it from webhooks once the cell's 100 ms LSN poller verifies the sale is durable in two regions; counts attempts. The only service that talks to the providers | [payment-service.md](docs/services/payment-service.md) |
| **worker-service** (Node.js on AWS Lambda, **one set per cell**) | All background work, triggered by SQS and EventBridge Scheduler: hold-expiry timers (checking `expires_at` to support re-enqueued 5-minute extensions) and the sweeper, outbox relay, tickets, refunds, audits, failover rebuild and reconciliation. No servers and no workflow engine | [worker-service.md](docs/services/worker-service.md) |
| **websocket-service** (Centrifugo + Node.js MSK consumer) | Pushes seat changes to fans from the nearest region, consumed from Amazon MSK (and updating the regional seat-cache Redis), plus each fan's own hold updates on a personal channel; recovers missed changes on reconnect; changes no booking data | [websocket-service.md](docs/services/websocket-service.md) |
| **catalog-service** (Node.js, shared per region) | Places, venues, seat maps, performers, events, tiers and prices, managed by admins in the Catalog database; chooses each event's cell, and so its write shard, and copies the venue and seat map it uses into that shard | [DATABASE-DESIGN.md](docs/database/DATABASE-DESIGN.md) |
| **identity-service** (Node.js, shared per region) | Fan sign-up, sign-in, password resets, and session token issuance backed by the dedicated **Identity database** (isolated from Catalog DB), with pre-registration support and rate-limited sign-up queueing during mega on-sales | [DATABASE-DESIGN.md](docs/database/DATABASE-DESIGN.md) |
| **notification-service** (Node.js, shared per region) | Ticket and refund messages through Amazon SES (e-mail) and Amazon SNS (SMS), with the buyer's e-mail from the booking and the phone number from the fan's account | — |

**Stack:**
- **Monorepo:** Turborepo with `apps/web`, `apps/api-gateway`, `apps/read-gateway`, `services/*` and shared `packages/*` (tRPC types, Drizzle schemas, Redis scripts, seat changes, job definitions).
- **Frontend:** React, TypeScript, Vite, tRPC and TanStack Query, the provider's web SDK; served from S3 through CloudFront.
- **Backend:** Node.js and TypeScript, with Zod validation and mTLS between services; Centrifugo (open source) for WebSockets, with its JavaScript SDK in the app.
- **Data, streaming and jobs:** Aurora PostgreSQL 18.6.2 (Global Database for failover copies, Debezium CDC + Amazon MSK into each region's read database) with RDS Proxy, ElastiCache for Redis (2-region Global Datastore per cell + MSK-fed regional seat-cache Redis), AWS Lambda, Amazon SQS, EventBridge Scheduler, S3.
- **Payments:** two providers per market (Stripe, Adyen, Razorpay or PayPal) through API, SDK and signed webhooks; a PSP simulator in development.

---

## 5. Data & Double-Booking

### 5.1 Where data lives

| Store | Holds |
|---|---|
| **Aurora writer** (one per cell, its write shard, in its active region) | The cell's events with copies of the venues and seat maps they use, their tickets, and every booking from Pay on, with its payments, seat history and outbox: the source of truth. Holds not yet paid for are not here. Runs a single Debezium replication slot with capped WAL (`max_slot_wal_keep_size`) and a 100 ms background LSN poller |
| **Failover copy** (one per shard, in its failover region) | The whole shard, under a second behind. Serves **zero** application queries; durability is verified via the active writer's LSN poller, and it is promoted in a failover |
| **Read database** (one per region) | Every shard, the catalog, and public user profiles, merged from **Amazon MSK** CDC topics, about a second behind: every query that the edge cache doesn't answer ([§3.2](#32-cells-write-shards-and-read-databases)) |
| **Catalog database** (writer in us-east-1, a read-only copy in every region) | Places, venues, seat maps, performers and genres, managed by admins. Feeds every read database via MSK |
| **Identity database** (writer in us-east-1, a read-only copy in every region) | Users, Argon2id password hashes, and refresh tokens, written by `identity-service` and isolated from Catalog DB so sign-up bursts never impact catalog operations. Public user profiles (password hashes excluded) feed every read database via MSK |
| **Cell's Redis** (per cell: primary in its active region, **one** read-only copy in its failover region) | Holds until the fan pays (each with its fan, tickets, prices and expiry), each event's authoritative seat state and seat stream, GA pools, fan limits, idempotency keys, waiting room, payment status. Everything except the unpaid holds can be rebuilt from the database ([Redis design](docs/redis/REDIS-DESIGN.md)) |
| **Regional seat-cache Redis** (one shared cluster per region, fed via MSK) | Replicated snapshots of held/sold seats and payment status for all events worldwide, serving local browse snapshots, payment-status polls, and Centrifugo without Global Datastore's 3-region limit |
| **Rate-limit Redis** and **Centrifugo's Redis** (per region, not copied) | Rate limits; Centrifugo's channel history |
| **Amazon MSK (Kafka)** | Buffered CDC streams from every write shard, Catalog DB, and Identity DB, plus global seat-stream and payment-status fan-out topics replicated across regions |
| **SQS** | Per region: webhooks not yet delivered to their cell. Per cell: hold timers (≤ 15 min delay per message, re-enqueued on extensions), and ticket and refund jobs waiting to run |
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

- **Consistency.** Holds and sales are strongly consistent: one Redis primary decides each event's holds and one writer (its shard's) its sales, ACID, with every commit stored in three AZs and every sale confirmed only once the cell's 100 ms LSN poller confirms it is durable in a second region. What fans *see* is eventually consistent: read databases are about a second behind, the edge cache one second, and screens update live. A stale screen can lead to "just taken", never to an oversell.
- **Retention.** Idempotency keys 24 h; holds expire with their time; bookings, payments and seat history 7 years (archived to S3); backups 35 days; MSK topics 7 days (compacted for seat snapshots).

### 5.2 Preventing double-booking

Three ways a ticket could be sold twice, all settled in the event's cell:
- **The same fan twice** (double click, retry, refresh): disabled button, idempotency key, one hold per fan per event, unique constraints.
- **Two fans, same seat:** the cell's Redis script holds the seat for the first in about a millisecond; the other gets "just taken" (HTTP 409) with nearby free seats. The database confirms the winner's claim at Pay.
- **Two fans, two continents:** the regional seat-cache Redis in a fan's own region is read-only, so both Reserve requests route straight to the event's cell `api-gateway`, and it is the same race as above.

| # | Layer | Where | Stops |
|---|---|---|---|
| 1 | **One cell, one writer, one lease** | Edge + write lease | Two regions deciding the same ticket, even during a failover: other regions hold only read-only copies |
| 2 | **Button disabled in flight** | React app | Accidental double clicks (UX only, never trusted) |
| 3 | **Waiting room + rate limits** | Cell Redis + regional Redis | Floods and bots |
| 4 | **Idempotency key** | Cell Redis + Aurora | Retries creating a second hold or charge |
| 5 | **One action at a time** | Cell Redis | A second Reserve from the same fan with a different key |
| 6 | **Seat hold** (one script, 10 min) | The cell's Redis | Two fans for one seat: the first hold wins, the other gets "just taken" with alternatives |
| 7 | **Conditional claim at Pay** | Aurora writer | A seat claimed only if still free, so a hold lost in a Redis failover can never sell a seat twice |
| 8 | **Constraints** | Aurora writer | One owner per ticket, one active booking per fan per event, unique payment keys |
| 9 | **Audit every minute** | worker-service | Drift between Redis and the database is repaired from the database; a mismatch inside the database pauses that event's sales and pages on-call |

```mermaid
sequenceDiagram
  participant A as Alice
  participant B as Bob
  participant GW as Cell api-gateway
  participant RD as Cell's Redis
  participant PAY as Cell payment-service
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
  A->>PAY: pay (through cell api-gateway)
  PAY->>DB: claim A12 only if still free
  DB-->>PAY: claimed, payment started
```

Losers never reach the database, and neither does Reserve: 500 fans racing for 100 GA tickets produce exactly 100 holds in Redis, and the writer sees only the fans who go on to pay. A fan in Mumbai and one in New York clicking the same seat are decided by arrival order at the cell's Redis; what Mumbai's screen showed only affects what that fan *sees*, never who wins. Payments are protected the same way: the same key returns the same payment, the provider gets our payment id as its own idempotency key, and a booking is never freed while its payment is processing.

---

## 6. Integration

| From → to | Style | Notes |
|---|---|---|
| App → cell `api-gateway` / regional `read-gateway` | Synchronous tRPC over HTTPS | One round trip per action; cell paths isolated from regional browse paths |
| App → regional `read-gateway`: payment status | Polling every 1.5–3 s, up to 30 s | Read in ~2 ms from the fan's own region's seat-cache Redis |
| Cell `api-gateway` → cell `payment-service` | Synchronous internal call, mTLS | Same cell; deadlines, circuit breakers, idempotency key passed through |
| Payment provider → `read-gateway` → cell `payment-service` | Signed webhook → the receiving region's SQS inbox → the payment's cell | Acknowledged once stored; forwarded until delivered; each event recorded once |
| Any service → background work | Outbox entry committed with the change (for a hold, a delayed SQS timer right after Reserve, re-enqueued on extension) → SQS → worker-service on Lambda | A sweeper and an outbox relay every minute catch any message not sent; every job is safe to run twice |
| Seat changes → fans | Appended to the event's seat stream by the cell Redis script → relayed to Amazon MSK → consumed in every region into seat-cache Redis + Centrifugo → WebSocket | Never read back from database replication; batched in each region about every 100 ms (200 ms under extreme load) |
| Shards → read databases | Debezium CDC → Amazon MSK → regional read-database sink | Every shard, Catalog DB, and public user profiles into every region's read database, about a second behind; read-only to the app; capped WAL on writers |

**Rules.** Only the per-cell `api-gateway`, regional `read-gateway`, and `websocket-service` are public. No request waits for a bank. Background work goes only through the outbox. Every call has a deadline and every action is idempotent, so retries are safe; each service retries at most once per call, with jittered backoff and within a retry budget, and apps back off with jitter too, so a recovering writer is never flooded.

**External systems.** Payment providers (API, SDK, webhooks), Amazon SES and SNS (e-mail, SMS) and CloudFront (static app). Each sits behind an adapter; payments have a primary and a secondary provider per market.

---

## 7. Security & Compliance

| Area | Design |
|---|---|
| **Exposure** | Browsers reach only CloudFront, Global Accelerator and the provider's own components; providers reach only the `read-gateway` webhook routes. Everything else is private |
| **Identity** | Sign-up and sign-in through Dhoomdhaam's `identity-service`, with Argon2id password hashes in the dedicated **Identity database**, read at sign-in from its copy in the fan's region. It issues short-lived session tokens (ES256) signed with a multi-region KMS key, checked locally in every cell's `api-gateway` and renewed in any region; services take the user id only from the token; roles plus ownership checks |
| **Webhooks** | Signature checked on the raw bytes before the inbox and again in `payment-service`, old or repeated events rejected, amount and hold matched; WAF limits the routes to provider IP ranges |
| **Service to service** | mTLS, network policies (a cell's `payment-service` accepts calls only from its own cell's `api-gateway`, `worker-service`, and the regional webhook forwarder), an IAM role per pod and per function, a read-only Redis user for consumers, a dedicated Debezium replication user per shard |
| **Data** | TLS 1.3 in transit, KMS encryption at rest, secrets in AWS Secrets Manager replicated to each cell's failover region (provider API keys held only by `payment-service`), personal data encrypted at rest; public user profiles reach every region's read database |
| **Abuse** | WAF Bot Control and CAPTCHA, Shield Advanced, per-user limits, 8 tickets and one active hold per fan per event, admission tokens bound to user and event, pre-registration and rate-limited sign-up queueing before mega on-sales |
| **Compliance** | PCI DSS: card data goes straight to the provider and never touches Dhoomdhaam. GDPR/CCPA and India's DPDP Act (erasure on request; residency of copied personal data: [database design §10](docs/database/DATABASE-DESIGN.md#10-open-questions)), SOC 2 controls, all-in pricing (FTC), BOTS Act and WCAG 2.2 AA |

---

## 8. Reliability & Performance

### 8.1 Availability

**How 99.99% is measured.** Booking availability is the share of valid Reserve, Pay and payment-status requests that succeed, measured at the edge over 30 days across all events. "Just taken" and a card decline count as successes; provider outages and paused events count as failures. 99.99% leaves 0.01% of requests: the equivalent of about **4.3 minutes** of full outage a month.

**How the budget is spent.** Each failure costs its duration × the share of bookings it touches. Full cell isolation (including per-cell `api-gateway`) keeps that share small: one cell carries about a sixth of bookings.

| Failure | Expected | What it touches | Budget used per month |
|---|---|---|---|
| Aurora writer failover | ≤ 2 a month | One cell's payments pause < 30 s; Reserve continues | ≈ 5 s |
| Redis node failover | ≤ 2 a month | One cell's Reserve, a few seconds | ≈ 2 s |
| An AZ impaired | ≤ 1 a month | Requests in flight, plus failovers of cells whose writer or Redis primary was there | ≈ 15 s |
| A bad release | ≤ 2 a month | One cell's canary until automatic rollback | ≈ 10 s |
| A payment provider down | ≤ 1 a month | One market until the secondary provider takes over (~1 min) | ≈ 20 s |
| **Normal month** | | | **≈ 1 min** |
| A whole region lost | ≤ 1 a year | Its cells (a third of bookings) for ~6 min (automated failover) | ≈ 2 min in that month: **≈ 3 min total** |

A data-corruption restore is not in the budget: it would break the month. It is prevented (backward-compatible migrations, released cell by cell, reviewed data fixes) and, if it happens, limited to one cell's events.

**What happens when something fails:**

| If this fails | What happens | Fan impact |
|---|---|---|
| A pod or node | Pods spread over 3 AZs; EKS reschedules them; calls are retried with the same key | None |
| All of a cell's services (including its `api-gateway`) | Recreated in the same region within about a minute: a bad release is rolled back automatically, and anything else lost is re-applied from Git by Argo CD, with images already in the region. Neighbor cells are completely untouched. Aurora and Redis keep the cell's data | That cell's bookings pause about a minute |
| An AZ | Each region already runs enough to lose one AZ without scaling. Zonal autoshift moves traffic away from an impaired AZ, and writers and Redis primaries there fail over | Requests in flight retried; writes in the affected cells pause < 30 s |
| A cell's Aurora writer | A reader in another AZ is promoted; RDS Proxy holds connections; no committed data is lost. Reserve continues in Redis; Pay answers "try again" and webhooks wait in their inbox. The waiting room pauses admissions and ramps back up | That cell's payments pause < 30 s |
| A primary node of a cell's Redis | A replica is promoted in seconds. Holds taken in the last moment may be lost: their fans are told to pick again, and the claim at Pay stops a seat being sold twice. Waiting-room order survives in fans' signed place tokens | That cell's reserves pause briefly; a few fans pick again |
| A cell's Redis, for longer | The waiting room stops admitting and fans keep their place; Reserve for that cell's other events takes the hold straight in the database (Pay's claim, taken early), with a cap on concurrent claims | Slower reserves; queued on-sales wait |
| Rate-limit Redis | Rate limits fall back to WAF rules | None for booking |
| A region's seat-cache Redis or MSK consumer | `read-gateway` falls back to the nearest other region's seat-cache Redis or the cell's primary until it catches up; holds and sales don't use it | Live updates and payment status slightly slower there |
| A region's read database (or its MSK sink) | Its queries move to the next nearest region's read database while it catches up from MSK offsets; write shards are unaffected because WAL is decoupled by MSK and capped by `max_slot_wal_keep_size` | Slower browsing for a while |
| Payment provider | Circuit breaker opens; new payments go to the market's secondary provider; holds stay valid | A different checkout for about a minute |
| Webhook delivery | Webhooks wait in the receiving region's inbox until the cell takes them; `payment-service` asks the provider after 15 s | Longer "confirming" |
| worker-service (Lambda, SQS, Scheduler) | Messages wait in their queues and are retried; the sweeper and outbox relay catch anything missed within a minute. Seats still return on time, because a hold past its expiry counts as free to every script and read, expired bookings count as free in the database, and screens keep their own timers | Late e-mails |
| websocket-service | Devices reconnect to another pod or region and get a snapshot from the regional seat-cache Redis | Updates pause 1–2 s |
| Catalog DB or Identity DB writer | Its eu-central-1 copy is promoted independently; sign-ins, renewals, browsing and sales go on from the copies, read databases and shards | Admin edits (Catalog) or new sign-ups (Identity) wait a few minutes |
| Identity service in one region | Signed-in fans keep their session tokens, renewed by any region; sign-ins go to the nearest other region | None |
| **A whole region** | Browsing moves to the nearest healthy region at once; automated synthetic quorum fails its cells over to their failover region with every confirmed sale ([§3.3](#33-zones-regions-and-failover), [§8.4](#84-backups-and-disaster-recovery)), and cells move back once their region is rebuilt | Booking for those cells pauses ~6 min; holds taken in the last second are lost |

### 8.2 Scale

- **Reads (10–20k/s):** the edge's 1-second cache absorbs repeated public queries; the rest are served in each fan's region by `read-gateway`, the regional read database (Serverless v2 readers scale up to 15), and the shared regional seat-cache Redis.
- **Writes:** Reserve costs one Redis script inside the cell's own `api-gateway`, so only fans who pay reach a writer, and a mega on-sale never starves other cells. The waiting room admits ~300 buyers/s per hot event, slower when the writer is under strain. Each cell has its own writer, a mega on-sale gets a cell of its own, and new cells are added as volume grows.
- **Sign-up bursts:** The Identity DB is isolated from the Catalog DB, and mega on-sales prompt pre-registration with a rate-limited sign-up queue so sudden bursts of first-time buyers never saturate `us-east-1` writes.
- **Payments:** no open connection per payment, and no remote DB queries per sale (handled by the 100 ms LSN poller); a poll is a 2 ms read of the regional seat-cache Redis.
- **50k WebSockets:** spread over Centrifugo pods in every region, with spare room for a neighbor region's fans.
- **Background jobs:** Lambda scales with each queue's depth, with a cap per queue so a burst of expiries can't flood a cell's writer.
- **Spare capacity:** every region carries enough to lose an AZ without scaling, and reserves isolated capacity pools for the cells it takes over if a nearby region is lost: eu-central-1 for the cells of us-east-1 or of ap-south-1 (one region is lost at a time), and us-east-1 for those of eu-central-1.
- **Spikes:** capacity is raised before every scheduled on-sale, and the waiting room switches on by itself for an unscheduled one. Under extreme load, history and analytics are shed first; holds, payments and webhooks are never shed.

### 8.3 Latency

| p95 | Fan near the event's cell | Fan on another continent |
|---|---|---|
| **Reserve** | ≈ 90 ms | ≈ 300 ms |
| **Start payment** | ≈ 240 ms | ≈ 450 ms |
| **Payment status poll** | ≈ 45 ms | ≈ 45 ms (own region's seat-cache Redis) |
| **Queries** | 10–50 ms | 10–50 ms (own edge or region) |

Reserve is one backbone round trip (40–245 ms), plus one Redis script (≈ 2 ms) that also appends the change to the seat stream; it never waits for a database. Pay adds the checkout transaction (≈ 15 ms) and the provider's API (~120 ms). The bank's checks happen in the provider's SDK, outside any request, and confirmation waits for the 100 ms background LSN poller to see the commit in the failover copy (typically 0.1–0.3 s) inside the app's polling. After a failover, a cell answers from its failover region until it moves back. Fans near its venues then add one round trip to that region (≈ 90–160 ms with today's regions): Reserve takes ≈ 180–250 ms instead of ≈ 90 ms, still within the 500 ms target.

### 8.4 Backups and disaster recovery

| Scenario | Data loss (RPO) | Recovery (RTO) |
|---|---|---|
| Server or AZ failure | 0 | < 30 s |
| All of a cell's services | 0 | ~1 min, recreated in the same region |
| Region lost | None for confirmed sales, each already durable in a second region. Payments still in flight are restored from provider records before sales reopen; holds taken in the last second are lost | ~6 min, automated in the failover region |
| Bad change or corruption | Point-in-time restore (35 days, copied to a second region), one cell | ~1 h for that cell's events |
| A cell's Redis lost in its region | Holds not yet paid for; their fans pick again. Sold seats, the holds of bookings and GA pools are rebuilt from the database; queues from fans' place tokens | Minutes |

**Cell failover** to its failover region (automated runbook in ARC, drilled every quarter for each cell):

| Step | What happens | Time |
|---|---|---|
| 1. Detect (Automated) | Cell health is checked every minute from all three regions. If 3 out of 3 external synthetic probes AND ARC health checks confirm the home region (or cell) is unreachable for 120 seconds, the failover automation triggers without waiting for human-in-the-loop approval (on-call is paged simultaneously) | 2 min |
| 2. Fence | ARC moves the cell's write lease to the failover region. The old region stops writing to the cell within seconds, and stops on its own if it can't renew the lease | < 30 s |
| 3. Promote | Aurora Global Database promotes the cell's failover copy and Global Datastore promotes the failover copy of the cell's Redis (both started by the runbook), and the cell's services (`api-gateway`, `payment-service`, `worker-service`) scale to full size on the reserved capacity; the old clusters come back only as copies | ~1 min |
| 4. Route | The cell's Route 53 name now points at the failover region; the edge and webhook forwarding follow it. No CloudFront or other AWS configuration changes | ~1 min |
| 5. Restore | The failover region's worker-service checks the promoted Redis against the promoted database and corrects every booking and sold seat from it (holds taken in the last second before the loss are gone, and their fans pick again), and reconciles every payment the provider confirmed since the start of the loss window; its sweeper and outbox relay pick up every expired booking and unsent job from the promoted database. Debezium attaches to the new writer and resumes streaming into MSK; regional read databases continue consuming MSK offsets without triggering `INITIAL SYNC` table dumps | ~1 min |
| 6. Resume | Queued fans rejoin the waiting room in their places; admissions ramp back up | seconds |

**Moving back**, once the home region is healthy (planned, drilled with every failover):

| Step | What happens | Time |
|---|---|---|
| 1. Rebuild | Terraform and Argo CD recreate from Git whatever the home region lost; the cell's old database there has rejoined as its failover copy and caught up | Depends on the outage |
| 2. Switch over | At a quiet time, never during an on-sale: admissions pause, Aurora Global Database's switchover moves the writer home with no data lost and Global Datastore moves the cell's Redis primary home with its open holds, ARC moves the write lease and the cell's name back, and Debezium switches back to the home writer | Writes pause a minute or two |
| 3. Restore | The home region's worker-service checks the cell's Redis against the database and admissions ramp back up; the failover region shrinks the cell's services back to small size | ~1 min |

---

## 9. Observability

- **Tracing:** OpenTelemetry from the browser through every service, webhook, MSK topic and job, across regions.
- **Metrics** (Managed Prometheus and Grafana): rate, errors and duration per endpoint and per cell; Aurora and Redis saturation; failover-copy LSN lag and 100 ms LSN poller delay; PostgreSQL replication slot WAL usage (`max_slot_wal_keep_size` headroom); MSK broker health and consumer lag per regional read database and seat-cache relay; time for a sale to reach a second region; holds per second, lost races, holds that reach Pay; payment success per provider and webhook delay; inbox, outbox and job-queue backlog; time from hold expiry to release; change-to-screen latency; budget used this month.
- **Logs:** structured JSON in CloudWatch, with trace id and no personal data.
- **Synthetics:** canaries on three continents browse, reserve and pay (test mode) against every cell every minute. They also drive the automated failover quorum.

| SLO | Target |
|---|---|
| Booking availability (§8.1) | 99.99% over 30 days |
| Reserve latency | p95 < 500 ms from every continent |
| Failover-copy LSN lag | < 1 s |
| Read database lag (via MSK) | < 2 s |
| Cell Redis failover-copy lag | < 1 s |
| Sale durable in a second region before the fan is told | p95 < 0.5 s |
| Inbox, outbox and job queues | Oldest entry < 1 min |
| Hold release | Within 5 s of expiry; under 2 min at worst |
| Recovery inside a region (a server, an AZ, a writer, a Redis primary, a cell's services) | < 1 min |
| Cell failover (automated) | < 6 min, proven in every quarterly drill |
| **Double-sold tickets** | **0**: the audit pauses sales and pages on-call |

---

## 10. CI/CD & Deployment

```mermaid
flowchart LR
  PR["Pull request"] --> B["Lint, type-check,<br/>unit tests"]
  B --> IT["Concurrency tests<br/>real Postgres, Redis,<br/>Kafka, SQS, PSP simulator"]
  IT --> IMG["Signed images<br/>ECR, every region"]
  IMG --> STG["Staging, two regions<br/>end-to-end + failover drill"]
  STG --> PROD["Production<br/>cell by cell, region by region"]
```

- **Quality gate:** the concurrency suite runs two fans for one seat, 500 fans for 100 tickets, double clicks on Reserve and Pay, a Redis failover that loses holds, early, late, duplicate and forged webhooks, expiry during payment (including SQS 15-minute cap re-enqueue on both 5-minute extensions), a lost or duplicate timer message, and a refunded late success.
- **Infrastructure:** Terraform for AWS, Helm for services, Argo CD for GitOps deploys to every regional cluster.
- **Releases:** each cell's services (including its `api-gateway`) one cell at a time, shared supercell services one region at a time, each a canary with automatic rollback; Lambda versions shifted gradually, backward-compatible database changes applied to the read databases before the shards, no deploys during major on-sales.
- **Game days:** AWS Fault Injection Service runs AZ power interruptions, Redis and writer failovers, MSK consumer stalls, and the loss of all of a cell's services, monthly in staging and quarterly in production; every cell fails over automatically to its failover region and back once a quarter.
- **Environments:** dev (Docker Compose), staging (two regions) and prod, each in its own AWS account.

---

## 11. Trade-offs & Local Development

### 11.1 Key decisions

| Decision | Gain | Cost |
|---|---|---|
| Independent cells, each owning its own `api-gateway` | Full blast-radius isolation: a 50k flash sale, slow Redis, or bad `api-gateway` release touches only one cell (a sixth of bookings), never the region's other cells or browsing | More `api-gateway` deployments to run; requires a thin regional `read-gateway` for non-cell queries and webhook intake; an event can't move cells once on sale |
| Writes sharded by event location: each cell's database is the only writer for its events | Exactly one decider per ticket: writable copies in several regions could each sell seat A12 at the same moment and find the clash only after copying. Each shard holds only its events, so it stays small and one on-sale can't slow another; an event never spans shards, so a cart across tiers is one local transaction, never a two-phase commit across regions | A fan far from an event's home region crosses the ocean once on Reserve and Pay (≈ 300 ms) |
| One read database per region, merged via **Debezium + Amazon MSK** (with capped writer WAL) | Every region reads every event locally, and lists, search and "my bookings" are single queries with nothing merged in the app. Buffering through MSK prevents a lagging read DB from bloating a writer's WAL disk and eliminates 3× `INITIAL SYNC` table-dump storms after a failover | Running Debezium connectors and MSK MirrorMaker 2 across regions; about a second behind; schema changes must reach the read databases first |
| Separate **Catalog DB** and **Identity DB** (both Aurora Global Databases) | A regional sign-up surge before a mega on-sale never slows admin catalog operations; plain unique keys enforce one account per e-mail and phone; sign-ins read locally in every region | Two small global clusters instead of one; new sign-ups cross to us-east-1 (mitigated by pre-registration and sign-up queueing) |
| Recover inside the region first; automated failover on synthetic quorum | Most failures end in under a minute with no data lost. Automated failover on 3/3 external probe + ARC quorum removes human verification delay so regional outages stay inside the 6-minute RTO and 99.99% monthly budget | Requires rock-solid multi-region canary hygiene to prevent false-positive failovers |
| Fail over to the nearest region already running Dhoomdhaam, with reserved capacity | Failover in minutes with nothing to build; no standby-only regions to pay for and drill. Adding `ap-southeast-1` later offloads `eu-central-1` | Reserved capacity paid for all the time; after a failover, fans near the venue add a round trip (≈ 90–160 ms today, less as regions are added) |
| Failover by ARC routing control and write lease | No AWS console or CloudFront change during an outage; a cut-off region can't keep writing | Lease renewal is one more thing to monitor |
| Aurora Global Database failover copy verified by a **100 ms background LSN poller** | Managed promotion, 3-AZ storage, sub-second copies, and zero confirmed sales lost—without querying the remote failover copy per sale or exhausting connection pools during lag spikes | Confirmation waits for the LSN tick (0.1–0.3 s, hidden in polling); a sale that committed but never reached the copy was never confirmed, and is restored from provider records before sales reopen |
| Serverless v2 readers in the read databases | A region's read database costs little when the region is quiet | A cold read database takes a moment to grow during a remote on-sale |
| 1-second edge cache on public queries | Viral browsing never reaches the read databases | Seat maps up to a second staler; live updates cover it |
| Holds in Redis until Pay, claimed in the database at checkout | Reserve takes ~2 ms in the cell, never waits for a database and keeps working through a writer failover; the writer sees only fans who pay; the claim at Pay stays correct even if Redis loses a hold | A hold not yet paid for is lost if Redis loses it in a failover's last second, and its fan picks again; seat history starts at Pay; two systems kept in step by the audit |
| Cell Redis as a **2-region** Global Datastore (active + failover) + **MSK fan-out** to a shared regional seat-cache Redis | Preserves live holds across a regional failover while breaking free of AWS's 3-region Global Datastore hard cap and cutting quadratic `N × M` Redis cluster costs as cells and regions grow | Adds a lightweight seat-stream relay from cell Redis to MSK (~20–40 ms extra hop to distant screens, well inside the 100–350 ms target) |
| One Redis per cell, plus regional seat-cache, rate-limit, and Centrifugo Redis | A rate-limit or fan-out storm can't slow seat holds, and a cell's Redis failure touches only its events | Separate Redis roles to monitor |
| Signed waiting-room places | Queue order survives a Redis or region failure | Tokens must be checked on every admission |
| Sync payment start, async webhook confirm | No connection waits on the bank; works for 3-D Secure, wallets, UPI | The app polls; late webhooks need a provider check |
| Webhook inbox per region (via `read-gateway`) | A provider is never held up by a cell's failover | One more hop before confirmation |
| Two providers per market | A provider outage costs a minute, not the on-sale | Two integrations, contracts and reconciliations |
| Background jobs on Lambda, SQS and EventBridge Scheduler | No servers or workflow engine; scales to zero; nothing to replicate across regions, because every job is re-derived from the database | At-least-once delivery; because SQS `DelaySeconds` caps at 15 minutes, 5-minute hold extensions must enqueue a fresh timer message and ignore stale timers by checking `expires_at` |
| 10-min hold, +5 min while paying (at most twice), 3 attempts | Time to pay; a slow bank never loses the seat | A seat can be off sale for up to 20 minutes |
| Centrifugo per region, fed by MSK | Ready-made WebSockets with reconnect recovery, SDKs and fallbacks; 100–350 ms worldwide, a few bytes per change | Requires a regional consumer feeding Centrifugo and the regional seat-cache Redis from MSK. Comparison: [AWS API Gateway WebSockets vs Centrifugo](docs/services/aws-api-websocket-vs-centrifugo.md) |

**Cost.** Replacing `N × 3` full-sized ElastiCache Global Datastores with 2-region failover Global Datastores plus a shared regional seat-cache Redis offsets the cost of Amazon MSK, keeping production in the same **$76–104k/month** committed range ($0.06–0.07 per booking) while unlocking expansion beyond 3 AWS regions. Resilience is roughly $38–49k of the on-demand bill, for 99.99% instead of 99.95%, and about 40% of the bill can't scale down because it must be in place before a failure. Full model, assumptions and cost levers: [COST.md](docs/cost/COST.md).

**Main risks:** a region outage (in-region recovery first, then automated synthetic-quorum failover to the nearest running region, drilled every quarter), one writer's limit in a huge on-sale (a dedicated cell with its own `api-gateway`, adaptive admission), holds lost with a Redis primary (the claim at Pay; their fans pick again), MSK or read-database lag (lag alarms + capped writer WAL; seat maps stay live), a failing provider (secondary provider, hold extensions, refunds), bots (WAF, CAPTCHA, limits, pre-registration) and data corruption (cell-by-cell releases, one-cell restores).

### 11.2 Local development environment

Docker Compose runs the whole system on one machine as a single region with one cell:
- the React app, cell `api-gateway`, regional `read-gateway`, and all services;
- PostgreSQL (a writer, plus a read replica that plays the read database, with separate Catalog and Identity schemas);
- Redpanda (Kafka-compatible single binary) + Debezium for local CDC and seat-stream fan-out;
- Redis (one instance plays the cell's Redis, regional seat-cache Redis, rate limits and Centrifugo's Redis);
- Centrifugo (one node, Redis engine), fed by the local seat-stream consumer;
- a local SQS-compatible queue, with the job functions run by a local runner (sweeper and relay on a one-minute timer);
- a PSP simulator (success, decline, slow 3-D Secure, no webhook);
- a mail catcher.

It uses the same Redis scripts, transactions, outbox and jobs as production.

1. Start the Compose stack. Migrations and seed data (a concert with VIP, Front Row and GA, plus a "last ticket" event) load on start.
2. Open the app, pick a mock user, reserve and pay; choose the payment outcome in the simulator.
3. **Race:** two browsers reserve the last ticket at once. One wins and the other sees "just taken". A double click returns the same hold.
4. **Rules:** decline three times, or let a hold expire (including testing both 5-minute extensions and stale SQS timer dismissal). The seat greys back in on every screen.
5. **Test:** run the workspace tests. The concurrency suite must report zero double-booked tickets.