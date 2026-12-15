# Dhoomdhaam — Database Design

> The data flow and the relational schema behind the catalog, users, venues' seat maps, and every hold, checkout, sale and release. It turns [README §5](../../README.md#5-data--double-booking) and the service designs ([api-gateway](../services/api-gateway.md), [payment-service](../services/payment-service.md), [worker-service](../services/worker-service.md)) into tables, constraints and indexes. Part of the [Dhoomdhaam architecture](../../README.md).

| | |
|---|---|
| **Status** | Draft v2.8 for discussion · 2026-12-15, for architecture blueprint v1.6 |
| **Store** | PostgreSQL 18: Aurora PostgreSQL 18.6.2 in production, `postgres:18.6` locally; Drizzle ORM in `packages/db`, with one client per database: `catalogDB` (Catalog database), `identityDB` (Identity database), and `db` (regional write shard via RDS Proxy) |
| **Scope** | Places and venues, seat maps and the admin tools that build them, the catalog, users, bookings, payments, seat history and the outbox; the four kinds of database (Catalog database, Identity database, regional write shards, and regional read databases with 1 provisioned and 1 Serverless v2 reader), which one holds each table, and how rows reach the others via Debezium + Amazon MSK. Redis, SQS, S3 and Centrifugo state are listed only to show what is *not* in the database; Redis itself is designed in [REDIS-DESIGN.md](../redis/REDIS-DESIGN.md) |

**Contents:** [1. Principles](#1-principles) · [2. What lives where](#2-what-lives-where) · [3. The databases](#3-the-databases) · [4. Key decisions](#4-key-decisions) · [5. Entities](#5-entities) · [6. Data flow](#6-data-flow) · [7. Admin: building a seat plan](#7-admin-building-a-seat-plan) · [8. Schema](#8-schema) · [9. How the schema enforces the rules](#9-how-the-schema-enforces-the-rules) · [10. Open questions](#10-open-questions) · [11. Build order](#11-build-order)

---

## 1. Principles

1. **The database is final.** The regional cell's Redis decides who holds a seat; a conditional update in the region's Aurora writer (via RDS Proxy), when the fan pays, decides who gets it. Every guarantee that matters (one owner per ticket, one active booking per fan per event, no second charge) is also a database constraint.
2. **Layout and inventory are separate.** A venue's seat map describes the room once. Each event gets its own ticket rows generated from it: one per seat and one per standing place.
3. **Expired means free.** A booking in `HELD` stores its expiry time. Its tickets count as free the moment that time passes with no payment in progress, before any job has run.
4. **Money records are never deleted.** Bookings, payments and history end in a status. Soft delete is for what admins manage: places, venues, seat maps, performers, events.
5. **Background work goes through the outbox.** A follow-up job is a row committed with the change that needs it.
6. **Users live in their own Identity database, isolated from Catalog.** A user is written once in the Identity database and read locally at sign-in from each region's read-only copy; write shards store only `user_id` (from the signed session token) and buyer snapshot fields, with no cross-database foreign key (§3.7).
7. **Integer cents, UTC times, UUIDv7 keys.** Keys never collide across regional shards, so all three shards merge into one regional read database as they are. Prices are recorded with the hold at Reserve and copied onto the booking at checkout, so a later price change never alters a booking.
8. **A hold reaches the database only when its fan pays.** Until then it lives in the cell's Redis. Checkout, the first Pay, writes it as a booking in `HELD` with the hold's id.
9. **One write shard per region; buffered CDC into hybrid read databases.** Dhoomdhaam is read-heavy. Each region (`us`, `eu`, `ap`) runs **one** write shard fronted by RDS Proxy, and one read database with **1 provisioned reader and 1 Aurora Serverless v2 reader** behind a single Reader Endpoint. All shards, Catalog, and public user profiles flow into every regional read database through **Debezium and Amazon MSK (Kafka)**, preventing slow-subscriber WAL bloat and post-failover `INITIAL SYNC` storms (§3).

---

## 2. What lives where

| Data | Store | Why not the database |
|---|---|---|
| Places, venues, seat maps, genres, performers, users, events, tickets, bookings, payments, seat history, outbox | **PostgreSQL**, four kinds of database (§3): writes go to the Catalog DB, Identity DB, or the event's regional write shard; reads go to the region's read database (1 provisioned + 1 Serverless v2 reader; locally, one primary and its replica) | — |
| Venue, event and performer images | S3 (locally MinIO); the database keeps each object's key | Large files; served from the CDN |
| The fan's seat-map layout for a published event | Built from the database at publish; cached at the edge by version | Fixed once the event is published, so it can be cached for long |
| Holds not yet paid for: each hold's fan, tickets, prices and expiry; its seats; GA pools; the index of holds by expiry | Cell's Redis (2-region Global Datastore: active + failover region) | Settles races in ~1 ms and keeps Reserve off the database; rebuilt from `tickets` and `bookings`, except holds that never reached Pay |
| Sold seats, and the tickets each fan has bought per event | Cell's Redis | So Reserve can refuse a sold seat and check the 8-ticket limit without the database; rebuilt from `tickets` and `bookings` |
| Idempotency keys (24 h), one-action-at-a-time locks | Cell's Redis | Fast repeat check; `bookings.id` (the hold's id) and the unique key on `payments` are the backstop |
| Payment status for polling | Regional seat-cache Redis (fed via Amazon MSK) | ~2 ms local polls; `payments` is the fallback |
| Waiting room and admission | Cell's Redis + signed tokens held by the app | Order survives Redis loss through the tokens |
| Each event's seat state (held, sold and blocked seats, free counts, sequence number) and its seat stream of changes | Cell's Redis → relayed via **Amazon MSK** to every region's shared seat-cache Redis | Incremented on every change; a row per event would be a hot row. Scales past 3 regions without hitting ElastiCache Global Datastore's 3-region cap |
| Hold timers, ticket and refund jobs | SQS (locally, the local queue) | Fed from each hold's expiry at Reserve (re-enqueued on 5-min extensions to stay under SQS's 15-min cap) and from `outbox` |
| Channel history for reconnects | Centrifugo's Redis | Short-lived, display only |

---

## 3. The databases

Locally, one Postgres server holds the Catalog, Identity, and regional write shard databases, with a streaming replica for reads. In production, writes are **sharded by region** (1 cell per region: `us`, `eu`, `ap`) and **every region reads everything** through its read database, 1 provisioned reader and 1 Aurora Serverless v2 reader behind one Reader Endpoint ([README §3.2](../../README.md#32-cells-write-shards-and-read-databases)).

```mermaid
flowchart LR
  CS["api-gateway<br/>(admin catalog)"]
  ID["identity-service"]
  BS["payment-service<br/>worker-service"]
  CAT[("Catalog database<br/>one writer, us-east-1")]
  IDB[("Identity database<br/>one writer, us-east-1")]
  IDC[("Identity copies<br/>read-only, every region")]
  SH[("Write shards<br/>1 per region: us, eu, ap<br/>(via RDS Proxy)")]
  MSK(["Amazon MSK (Kafka)<br/>+ Debezium CDC<br/>(capped WAL slots)"])
  RD[("Read databases<br/>1 per region: 1 provisioned +<br/>1 Serverless v2 reader")]
  CS -->|"places, venues, seat maps,<br/>genres, performers"| CAT
  ID -->|"sign-ups, profile and<br/>password changes"| IDB
  IDB -->|"Aurora Global Database"| IDC
  IDC -->|"read at sign-in"| ID
  CS -->|"events, tiers, tickets"| SH
  CAT -.->|"copies of the rows each<br/>event uses, same ids"| SH
  BS -->|"bookings, payments,<br/>seat history"| SH
  CAT & IDB & SH -.->|"Debezium CDC"| MSK
  MSK -.->|"buffered offsets, ~1 s"| RD
  RD --> Q["Every read query in the region"]
```

### 3.1 Four kinds of database

| Database | How many | Holds | Written by |
|---|---|---|---|
| **Catalog database**: global venue and event reference data | One writer in `us-east-1`, with readers there and read-only copies in `eu-central-1` (failover) and `ap-south-1` (Aurora Global Database) | `countries`, `cities`, `venues`, `venue_images`, `seat_maps`, `seat_map_sections`, `seat_map_seats`, `genres`, `performers`, and an `outbox` for copy jobs | `api-gateway` (admin catalog), from the admin panel |
| **Identity database**: global user accounts, isolated from Catalog | One writer in `us-east-1`, with readers there and read-only copies in `eu-central-1` (failover) and `ap-south-1` (Aurora Global Database) | `users`, `user_credentials` | `identity-service` (sign-up, profile and password changes) |
| **Write shard**: the single booking database of one region | **One per region**: three (`us`, `eu`, `ap`), each fronted by **RDS Proxy** | Its region's `events`, `event_performers`, `event_images`, `event_tiers`, `tickets`, `bookings`, `booking_items`, `payments`, `payment_provider_events`, `seat_history` and `outbox`. Also copies of the catalog rows its events use (§3.3) | `api-gateway` (event setup, from the admin panel); `payment-service` and `worker-service` (checkout, sales, expiry), in the region's active cell |
| **Read database**: unified global read store | **One per region** (three): an Aurora cluster whose writer takes only the MSK sink's writes, with **1 provisioned reader** (steady baseline, warm cache) and **1 Serverless v2 reader** (capacity follows traffic, raised before scheduled on-sales) behind one Reader Endpoint | Every table of the Catalog DB, public `users` from Identity DB, and all three write shards, merged via MSK (§3.4) | Amazon MSK CDC sink only; read-only to the app |

- **Failover copies & 100 ms LSN poller.** Each regional write shard, the Catalog DB, and the Identity DB has one failover copy in its failover region (Aurora Global Database), under a second behind. **Failover copies serve zero application queries.** Instead, a lightweight 100 ms background LSN poller on each active write shard reads `aurora_global_db_status` and releases pending payment confirmations once their commit LSN is durable in the failover copy ([README §3.3](../../README.md#33-zones-regions-and-failover)).
- **Who reads which.** Every browse query in a region reads its read database, through its Reader Endpoint. Writers read only their own database: the api-gateway's admin catalog operations read the Catalog DB; checkout, Pay, webhooks and expiry read the event's regional write shard via RDS Proxy; `identity-service` reads `users` and `user_credentials` at sign-in from its region's copy of the Identity DB.

### 3.2 Catalog and Identity are unsharded, separate databases

- A write shard splits events by region (`us`, `eu`, `ap`). Catalog and Identity are **unsharded** global databases: every region needs the same venues, seat maps and performers, and every fan needs one global account with a unique e-mail and phone number.
- **Why Identity is separated from Catalog:** When a mega concert drops in Mumbai, tens of thousands of first-time fans sign up in the 10 minutes before the on-sale. Keeping `users` and `user_credentials` in their own Aurora cluster ensures a sign-up burst never slows down admin catalog operations or venue edits.
- **If either writer is down:** Admin edits (Catalog) or new sign-ups (Identity) wait until its `eu-central-1` copy is promoted. Sign-ins continue from the regional copies, and ticket sales continue uninterrupted on the regional write shards.

### 3.3 An event lives in its regional shard, with copies of what it uses

The Catalog database holds no events. When an admin sets up an event, the api-gateway places it in the regional write shard named by the venue's country (`countries.home_region`: `us`, `eu`, or `ap`) and writes the event, performers, images, tiers, and generated tickets there.

Each catalog row the event uses is **copied into the regional shard** in the transaction that stores the admin's choice, if the shard doesn't have it yet:

| Copied | When |
|---|---|
| The venue, with its city and country | The admin picks the venue |
| The published seat-map version, with its sections and seats | The admin picks the seat map; the event's tickets are generated from this copy |
| The genre and the performers | The admin picks them |

- **Same ids.** A copy keeps its original's id: `events.venue_id` in the shard holds the venue's id from the Catalog database.
- **Written by id.** A copy is inserted, or updated only by a newer version, so copying twice is harmless.
- **Later edits.** An edit to a venue, city, country, genre or performer commits with a `COPY_TO_SHARDS` job in the Catalog database's outbox. The job updates the copy in each of the 3 regional shards that holds it, seconds later.
- **Seat maps need no updates.** A published version never changes; a change is a new version, copied when an event picks it.
- **Not copied:** venue images, which booking never reads.

### 3.4 How a read database is filled (Debezium + Amazon MSK)

Rather than connecting 3 regional read databases directly to PostgreSQL logical replication slots on the write shards (which risks writer WAL disk exhaustion if a read DB lags, and triggers 3× `INITIAL SYNC` table-dump storms after a regional failover), every write database streams changes into **Amazon MSK (Kafka)** via a single **Debezium** connector:

```mermaid
flowchart LR
  CAT[("Catalog DB<br/>(1 slot, capped WAL)")] --> MSK
  IDB[("Identity DB<br/>(users only, capped WAL)")] --> MSK
  US[("Write shard: us<br/>(1 slot, capped WAL)")] --> MSK
  EU[("Write shard: eu<br/>(1 slot, capped WAL)")] --> MSK
  AP[("Write shard: ap<br/>(1 slot, capped WAL)")] --> MSK
  MSK(["Amazon MSK (Kafka)<br/>MirrorMaker 2 across regions"]) --> RD["Read DB in us-east-1<br/>(1 provisioned + 1 Serverless v2 reader)<br/>eu-central-1 and ap-south-1<br/>consume the same topics"]
```

- **Zero writer backpressure:** Every writer sets `max_slot_wal_keep_size` strictly and maintains only **one** local Debezium slot. If a regional read database stalls, MSK buffers the events for up to 7 days—the write shard's disk and IOPS are never affected.
- **No post-failover re-sync storms:** When a regional write shard fails over to its failover region, Debezium resumes from the promoted writer into MSK, and all three regional read databases keep consuming from their MSK offsets without running `INITIAL SYNC` table dumps.
- **Every shard writes the same tables.** All three shards (`us`, `eu`, `ap`) stream their `bookings` into each read database's single `bookings` table. Rows never collide because every key is a UUIDv7 (§4.4).
- **Each row arrives once.** A shard publishes only the tables it owns, never its catalog copies; the originals come from the Catalog DB.
- **Password hashes stay out.** Debezium on the Identity DB publishes `users` but never `user_credentials`; sign-in reads `user_credentials` from the region's Aurora Global Database copy of the Identity DB.
- **Schema changes** are backward compatible and reach the read databases before the write shards.

### 3.5 Joins and foreign keys

PostgreSQL can't join or point a foreign key across separate Aurora clusters. So **no query crosses databases**: each runs in one database that already holds every row it needs.

| Query | Runs on | Catalog / User rows come from |
|---|---|---|
| Browse, search, event page, counts, my bookings, reports | The region's read database (one Reader Endpoint) | Buffered CDC from Catalog DB, Identity DB (`users`), and all 3 write shards |
| Admin edits to places, venues, seat maps, genres, performers | Catalog database | It owns them |
| Event setup, checkout, Pay, webhooks, expiry | The event's regional write shard (via RDS Proxy) | The shard's catalog copies |
| Sign-in | The region's copy of the Identity database | It holds every user and password hash |
| Sign-up, profile and password changes | Identity database writer (`us-east-1`) | It owns them |

Foreign keys are enforced inside each database:
- **Catalog database:** between its own tables (venue → city → country; seat → section → seat map → venue).
- **Identity database:** `user_credentials.user_id` → `users.id`.
- **Write shard:** between its own tables, and to its catalog copies (`events.venue_id`, `tickets.seat_id`).
- **Users on write shards:** `user_id` on bookings and payments has no foreign key, because `users` lives in the Identity DB. It is taken only from the verified session token, and a nightly audit on the read database checks it (§3.7).
- **Read database:** foreign keys are not enforced on incoming MSK sink writes so out-of-order CDC topics never stall replication; every row was already validated by the database that wrote it.

### 3.6 Duplicated data

Every row is written in exactly one database. Every other copy is read-only, keeps the same id and is refreshed from its source, so a copy can lag but never becomes a second truth.

| Copy | Of | Written by | Why |
|---|---|---|---|
| Catalog rows in a regional shard | Only what that region's events use | `api-gateway` (admin catalog) | Local foreign keys, and a booking path that never leaves the shard |
| Buyer's name and e-mail on a booking | The user's row | Checkout, from the session token | Tickets are sent with no cross-region lookup; the booking keeps who bought it |
| Each region's read database | All 3 shards, Catalog DB, and `users` | Amazon MSK CDC sink | Every region reads everything locally, through one Reader Endpoint |
| Failover copy | Each regional shard, Catalog DB, Identity DB | Aurora Global Database | Promoted if its region is lost; serves zero app queries |
| Identity copy in each region | Whole Identity DB (including `user_credentials`) | Aurora Global Database | Sign-in reads locally in `< 5 ms` |
| Price on the booking | The tier's price at Reserve | Checkout | Frozen on purpose: a later price change never alters a booking |

### 3.7 Users

Dhoomdhaam runs its own `identity-service` in every region backed by the dedicated **Identity database**:

| Step | Where | What happens |
|---|---|---|
| **Sign-up** | Identity database writer, in `us-east-1` | One transaction writes `users` and `user_credentials`. Unique keys on e-mail and phone reject duplicates globally. The response carries the signed session token so the fan is logged in immediately without waiting for replication. Mega on-sales use pre-registration and a rate-limited sign-up queue |
| **Every region has the user** | Regional Identity DB copy, and regional read database | The Aurora Global Database copy holds every user and password hash under a second behind. The read database receives `users` (never `user_credentials`) via MSK for joins and "my bookings" |
| **Sign-in** | The region the fan is in | `identity-service` reads the user and password hash from the region's Identity DB copy and signs a short-lived ES256 session token with the region's replica of a multi-region KMS key |
| **Every request** | Every `api-gateway` | Checks the token's signature locally with the public key, taking `user_id` strictly from the token |
| **Profile or password change** | Identity database writer | A password change also advances `tokens_valid_after`, invalidating older refresh tokens |
| **Buying in another region** | The event's regional write shard | A Mumbai fan buys a New York ticket: the `us` shard writes the booking with `user_id`, name and e-mail from the token—zero cross-region DB calls |
| **Nightly audit** | Each read database | Reports any bookings or payments whose `user_id` has no `users` row |

---

## 4. Key decisions

### 4.1 Tickets are generated from the seat plan, not appended when a seat is picked

- **A. Pre-generated inventory (chosen).** When an event is set up, one `tickets` row is created for every seat in its seat map and for every place in a standing area, all `AVAILABLE`. Checkout changes existing rows: `AVAILABLE` → `HELD` → `SOLD`.
- **B. Append on selection.** Only the seat plan exists; checkout inserts rows on demand.

| | A. Pre-generated (chosen) | B. Append on selection |
|---|---|---|
| **Two fans, one seat** | Conditional update of one existing row | Unique index wait/fail |
| **General Admission** (no seat number) | Each checkout takes its *n* GA rows with `FOR UPDATE SKIP LOCKED`: parallel fans get different rows and nobody waits | Requires serializing behind one counter row per tier or risking oversells |
| **Expired booking, before job runs** | Claimable through one condition | Rows still occupy the unique index until closed |
| **Audit:** available + held + sold = capacity | Every ticket is a countable row | "Available" is only what is missing |
| **Seats not for sale** | Status `BLOCKED` on the row | Requires a separate table |
| **Rebuilding Redis after failover** | Read the rows | Recompute from plan + rows |

### 4.2 Tickets and bookings are different things; holds and bookings are one

- **Tickets and bookings are not duplicates.** A ticket is *inventory* (reused if a hold expires); a booking is an *order* (reference, payment, total, delivery).
- **Holds and bookings are one table.** A hold lives in the cell's Redis until its fan pays. Checkout writes it as a booking in `HELD` with the hold's id, and the same row transitions to `CONFIRMED`, `EXPIRED` or `RELEASED`.

### 4.3 Places, venues, performers and genres are tables

- **Countries and cities** standardize names and store the IANA time zone and `home_region` (`us`, `eu`, `ap`) used to route new events to the right regional write shard.
- **Venues** store address, description, and `numeric(9,6)` coordinates.
- **Genres and performers** are separate tables linked via `event_performers` with `billing_order`.
- **Images** live in S3; the database stores object keys, alt text, dimensions, and `is_cover`.

### 4.4 UUID primary keys

- **Every primary key is a UUIDv7**, generated by the app with PostgreSQL 18's native `uuidv7()` as the column default.
- **Time-ordered & merge-safe:** Appends cleanly to B-tree indexes like an integer sequence while guaranteeing zero collisions when `us`, `eu`, and `ap` shards merge into each regional read database.
- **The region is in the URL, not the id:** Public URLs and booking calls carry the event's regional cell (e.g., `/events/us/himalayan-echoes-kathmandu`), so CloudFront routes directly to that region's `api-gateway` without a lookup.

### 4.5 Soft delete

Every table has `created_at`, `updated_at` and `deleted_at`:

| Group | Tables | How `deleted_at` is used |
|---|---|---|
| **Managed by admins** | `countries`, `cities`, `venues`, `venue_images`, `seat_maps`, `seat_map_sections`, `seat_map_seats`, `genres`, `performers`, `events`, `event_performers`, `event_images`, `event_tiers` | Normal admin removal. Refused if used by an active event or an event with sales (`CANCELLED` instead) |
| **Inventory** | `tickets` | Only for draft events when changing seat maps; never after publish |
| **Money and records** | `bookings`, `booking_items`, `payments`, `payment_provider_events`, `seat_history`, `outbox` | Never set. Rows end in a status; archived to S3 for 7-year retention |
| **Personal data** | `users`, `user_credentials`, and buyer fields on `bookings` | Erasure overwrites personal fields with anonymous values across Identity DB and shards, then sets `deleted_at` |

---

## 5. Entities

### 5.1 Catalog database

```mermaid
erDiagram
  COUNTRY ||--o{ CITY : has
  CITY ||--o{ VENUE : has
  VENUE ||--o{ VENUE_IMAGE : gallery
  VENUE ||--o{ SEAT_MAP : "layouts, versioned"
  SEAT_MAP ||--|{ SEAT_MAP_SECTION : has
  SEAT_MAP_SECTION ||--o{ SEAT_MAP_SEAT : has
  GENRE {
    uuid id
    text name
  }
  PERFORMER {
    uuid id
    text name
  }
```

### 5.2 Identity database

```mermaid
erDiagram
  USER ||--|| USER_CREDENTIAL : "password hash"
```

### 5.3 Regional write shard (`us`, `eu`, `ap`)

```mermaid
erDiagram
  COUNTRY_COPY ||--o{ CITY_COPY : has
  CITY_COPY ||--o{ VENUE_COPY : has
  VENUE_COPY ||--o{ SEAT_MAP_COPY : "layouts used here"
  SEAT_MAP_COPY ||--|{ SEAT_MAP_SECTION_COPY : has
  SEAT_MAP_SECTION_COPY ||--o{ SEAT_MAP_SEAT_COPY : has
  VENUE_COPY ||--o{ EVENT : hosts
  SEAT_MAP_COPY ||--o{ EVENT : "sold with"
  GENRE_COPY ||--o{ EVENT : classifies
  EVENT ||--o{ EVENT_PERFORMER : billing
  PERFORMER_COPY ||--o{ EVENT_PERFORMER : plays
  EVENT ||--o{ EVENT_IMAGE : gallery
  EVENT ||--|{ EVENT_TIER : "price tiers"
  EVENT ||--|{ TICKET : inventory
  EVENT_TIER ||--o{ TICKET : prices
  SEAT_MAP_SEAT_COPY ||--o{ TICKET : "one per event"
  SEAT_MAP_SECTION_COPY ||--o{ TICKET : "standing places"
  EVENT ||--o{ BOOKING : for
  BOOKING ||--|{ BOOKING_ITEM : "tickets and prices"
  TICKET ||--o{ BOOKING_ITEM : "booked over time"
  BOOKING |o--o{ TICKET : "current owner"
  BOOKING ||--o{ PAYMENT : "up to 3 attempts"
  PAYMENT ||--o{ PAYMENT_PROVIDER_EVENT : "webhooks, once each"
  BOOKING ||--o{ SEAT_HISTORY : "every change"
```

| Group | Tables | Database | Written by |
|---|---|---|---|
| **Places & seat maps** | `countries`, `cities`, `venues`, `venue_images`, `seat_maps`, `seat_map_sections`, `seat_map_seats` | Catalog DB | `api-gateway` (admin catalog) |
| **Genres & performers** | `genres`, `performers` | Catalog DB | `api-gateway` (admin catalog) |
| **Users** | `users`, `user_credentials` | Identity DB | `identity-service` |
| **Events** | `events`, `event_performers`, `event_images`, `event_tiers`, `tickets` (generated) | Regional write shard | `api-gateway` (admin catalog) |
| **Booking & payments** | `bookings`, `booking_items`, `tickets` (status), `payments`, `payment_provider_events` | Regional write shard | `payment-service`, `worker-service` |
| **Records & jobs** | `seat_history`, `outbox` | Regional write shard (Catalog DB has its own `outbox`) | Every writer, in the same transaction |

---

## 6. Data flow

### 6.1 Life of a ticket and a booking

```mermaid
stateDiagram-v2
  [*] --> AVAILABLE: generated from the seat map
  AVAILABLE --> BLOCKED: admin blocks
  BLOCKED --> AVAILABLE: admin releases
  AVAILABLE --> HELD: checkout (first Pay)
  HELD --> HELD: checkout takes it from an expired booking
  HELD --> AVAILABLE: booking EXPIRED or RELEASED
  HELD --> SOLD: payment SUCCEEDED
  SOLD --> [*]
```

```mermaid
stateDiagram-v2
  [*] --> HELD: checkout, with the hold's id and expiry
  HELD --> HELD: payment processing at expiry, +5 minutes (at most twice)
  HELD --> CONFIRMED: payment SUCCEEDED
  HELD --> EXPIRED: time ran out unpaid
  HELD --> RELEASED: third failed payment
  CONFIRMED --> [*]
  EXPIRED --> [*]
  RELEASED --> [*]
```

### 6.2 Flows and the tables they touch

Every write is **one transaction** in one database (Catalog DB, Identity DB, or the event's regional write shard via RDS Proxy). "After commit" steps never run inside the transaction.

| # | Flow | Reads | Writes (one transaction) | After commit |
|---|---|---|---|---|
| 1 | **Build a seat map** | `venues` | Catalog DB: `seat_maps` (`DRAFT`), `seat_map_sections`, `seat_map_seats`; publish sets `PUBLISHED` and `capacity` | — |
| 1b | **Edit catalog row** | The row | Catalog DB: the row + `outbox` (`COPY_TO_SHARDS`) | Copy job updates the 3 regional shards |
| 2 | **Set up an event** | Published seat maps, `genres`, `performers` (Catalog DB) | Regional shard: catalog copies (§3.3); `events` (`DRAFT`), `event_performers`, `event_images`, `event_tiers`, generated `tickets` | — |
| 3 | **Publish an event** | Every ticket has a tier | `events` → `PUBLISHED`, `event_tiers.capacity` | Layout cached by version; cell Redis loads GA pools & blocked seats |
| 4 | **Browse** | `events`, `venues`, `cities`, `countries`, `genres`, headliners, tier counts (regional read DB, one Reader Endpoint) | — | Edge cache 1 s |
| 5 | **Event page** | Layout (cached long) + status snapshot (regional seat-cache Redis) | — | App subscribes to `seats:<event>` |
| 6 | **Reserve** | — | Nothing: one Redis script in the regional cell holds seats and appends "held" to the seat stream | 10-min delayed SQS timer; seat stream relayed to MSK |
| 7 | **Pay start** | Hold (cell Redis); on retries, booking (row locked) + payments | First attempt: `bookings` (`HELD`) → `tickets` claimed → `booking_items` → `seat_history` → `payments` (`INITIATED`) + `active_payment_id` | Provider call (outside transaction) |
| 7b | — provider answered | — | `payments` → `PROCESSING` with provider reference | Payment status relayed to MSK → regional seat-cache Redis |
| 8 | **Webhook: success** | `payment_provider_events` (dedupe), booking (row locked) | `payment_provider_events` → `payments` `SUCCEEDED` → `tickets` `SOLD` → `bookings` `CONFIRMED` → `seat_history` → `outbox` (send tickets) | Wait for 100 ms LSN poller (failover copy durable); Redis sell script → MSK fan-out; SQS job |
| 9 | **Webhook: failure** | Same | `payments` `FAILED`, clear `active_payment_id`. On 3rd failure: `tickets` `AVAILABLE`, `bookings` `RELEASED`, `seat_history` | Redis status; if released: Redis free script → MSK fan-out |
| 10 | **Late success** | Same | `payments` `REQUIRES_REFUND` → `outbox` (refund) | SQS job |
| 11 | **Hold timer / sweeper** | Booking by hold id (row locked) | Expired, no payment: `tickets` `AVAILABLE`, `bookings` `EXPIRED`, `seat_history`. Still processing (< 2 extensions): `expires_at` +5 min, `extension_count` +1, `seat_history` | Redis free/extend script → MSK fan-out; on extension, enqueue a **new** 5-min delayed SQS timer (staying under SQS's 15-min cap) |
| 12 | **Refund job** | `payments` | `payments` `REFUNDED` | Refund e-mail |
| 13 | **Send tickets job** | `bookings`, `booking_items`, `tickets` | `bookings.tickets_sent_at` (if empty) | E-mail, SMS |
| 14 | **Outbox relay** | `outbox` where unsent | `outbox.sent_at` | SQS message |
| 15 | **Audit** (every minute) | Tier counts vs `capacity`, `HELD`/`SOLD` vs Redis, stuck `INITIATED` payments | — (Redis repaired from DB) | Pause event and page on-call on DB mismatch |
| 16 | **My bookings** | `CONFIRMED` `bookings`, `booking_items`, seats, `events` (regional read DB: all 3 shards in one query) | — | — |
| 17 | **Sign up** | — | Identity DB: `users`, `user_credentials` | Session token in response; verification e-mail |
| 18 | **Sign in** | User + password hash (regional Identity DB copy) | — | Session token |
| 19 | **User audit** (nightly) | Bookings/payments without a `users` row (read DB) | — | Report to on-call |

### 6.3 Reserve and checkout in detail

**Reserve** is one atomic Redis script in the event's regional cell (all or nothing, zero DB writes):
1. Claim idempotency key (repeat returns existing hold).
2. Check fan limits (one active hold per event; max 8 tickets including already bought).
3. Hold chosen seats (or pull *n* GA ticket ids from the tier's pool).
4. Record hold details and add to expiry index.
5. Append `"held"` with expiry and sequence number to the event's seat stream (relayed to MSK).

**Checkout** (first Pay) is one transaction on the regional write shard (via RDS Proxy):
1. Close the fan's own stale `HELD` booking for this event if expired with no active payment.
2. Check the 8-ticket limit across `CONFIRMED` bookings + current hold.
3. Insert `bookings` (`HELD`, `id` = hold id). PK violation means retry → return existing booking.
4. Close any expired owner bookings on the chosen seats (`EXPIRED` + `seat_history`).
5. Claim tickets conditionally (`AVAILABLE` or freed in step 4; for GA, `FOR UPDATE SKIP LOCKED`). Roll back with 409 if fewer rows update than requested.
6. Insert `booking_items` with prices frozen from the hold.
7. Insert `seat_history` (`HELD`).
8. Insert `payments` (`INITIATED`) and set `bookings.active_payment_id`.

**Lock order:** Always lock `bookings` before `tickets`, and multiple rows in ascending `id` order to prevent deadlocks.

### 6.4 Reads: where each query goes

| Read | Goes to | Why |
|---|---|---|
| Event list, event page, counts, my bookings, search, admin lists, reports | Regional read database (**1 provisioned + 1 Serverless v2 reader**, one Reader Endpoint) | Display only; ~1 s behind via MSK; all 3 shards in one DB |
| Seat-map status snapshot, free count per tier | Regional seat-cache Redis (fed via MSK) | Includes unpaid holds; ~100–350 ms behind |
| Reserve, and hold check at Pay | Primary of the event's regional cell Redis | Authoritative holds |
| Checkout, Pay, webhooks, expiry | Regional write shard (via RDS Proxy) | Latest commit + row locks |
| Has a sale reached a second region? | **100 ms background LSN poller** (`aurora_global_db_status` on the local writer) | Zero queries against the remote failover copy; no connection pool exhaustion |
| Payment status poll | Regional seat-cache Redis, else writer via `payment-service` | ~2 ms local read |

---

## 7. Admin: building a seat plan

The admin panel (`apps/admin`) calls admin-only tRPC procedures on the `api-gateway` (open only to the `ADMIN` role), sharing one SVG seat-map component with `apps/web`.

### 7.1 Seat-map designer (per venue)

| Step | What the admin does | What is stored |
|---|---|---|
| **New map** | Names it, sets canvas size, optionally uploads floor plan | `seat_maps` (`DRAFT`, version 1) |
| **Draw sections** | Draws rectangles/polygons: *seated*, *standing* (with capacity), or *feature* (stage, entrance) | `seat_map_sections` with `outline` |
| **Add seats** | Generates rows, aisles, spacing, curve; marks accessible / restricted view | `seat_map_seats` with `(x, y)` |
| **Save** | Saves whole draft in one call with browser-generated UUIDv7s | Upserted by id; removed rows get `deleted_at` |
| **Validate & Publish** | Checks duplicate labels, bounds, capacities; locks map | `PUBLISHED`, `published_at`, `capacity` |
| **Change later** | "New version" copies as draft; existing events keep old version | New `seat_maps` row with `based_on_id` |

### 7.2 Event setup and pricing

| Step | What the admin does | What is stored |
|---|---|---|
| **Details** | Title, genre, performers, dates, venue, images | `events` (`DRAFT`), `event_performers`, `event_images` in the venue's regional shard (`us`, `eu`, `ap`) + catalog copies |
| **Seat map** | Picks a published seat map | Copied into shard; `tickets` generated (1 per seat + `capacity` per standing section) |
| **Tiers & Paint** | Creates `event_tiers` and assigns `tickets.tier_id` | `event_tiers`, `tickets.tier_id` |
| **Block & Rules** | Marks `BLOCKED` seats; sets `max_tickets_per_fan` (8), `hold_minutes` (10), `on_sale_at` | `tickets.status`, `events` |
| **Publish** | Validates all tickets have tiers + cover image | `PUBLISHED`, `published_at`, `event_tiers.capacity` |
| **After publish** | Can block/release seats and edit details; map and tiers are fixed | `tickets.status` + `seat_history` + Redis block script → MSK |

### 7.3 What the fan's seat map loads

| Part | Contents | Freshness |
|---|---|---|
| **Layout** | Sections, seats, ticket ids, tiers, prices | Fixed at publish; cached long at edge by version |
| **Status snapshot** | Held, sold, blocked ticket ids, free counts, sequence number | Regional seat-cache Redis; 1 s edge cache |
| **Live changes** | Changed tickets only over `seats:<event>` | 100–350 ms worldwide via MSK + Centrifugo |

---

## 8. Schema

### 8.1 Conventions

| Topic | Choice |
|---|---|
| **Primary keys** | `id uuid`, UUIDv7, app-generated with `uuidv7()` default (§4.4) |
| **Audit columns** | `created_at`, `updated_at`, `deleted_at` (`timestamptz`) on **every** table |
| **Status columns** | `text` with `CHECK` constraint (typed union in Drizzle) for backward-compatible migrations |
| **Money & Time** | `*_cents integer` + `currency char(3)`; `timestamptz` in UTC |
| **Foreign keys** | Within one database only; `user_id` on write shards has no FK (§3.7). Restrict hard deletes everywhere |

### 8.2 Places (Catalog DB)

- **`countries`**: `id` (PK), `iso_code` (`char(2)`, UQ), `name` (`text`), `home_region` (`text`: `us`, `eu`, `ap`).
- **`cities`**: `id` (PK), `country_id` (FK → `countries`), `name` (`text`), `region` (`text`, nullable), `time_zone` (`text` IANA). UQ (`country_id`, `region`, `name`) among live rows (`NULLS NOT DISTINCT`).

### 8.3 Venues (Catalog DB)

- **`venues`**: `id` (PK), `city_id` (FK → `cities`), `name`, `slug` (UQ live), `description`, `address_line1`, `address_line2`, `postal_code`, `latitude` (`numeric(9,6)` CHECK −90..90), `longitude` (`numeric(9,6)` CHECK −180..180). Index: (`city_id`).
- **`venue_images`** (Catalog DB) & **`event_images`** (regional write shard): `id` (PK), `venue_id`/`event_id` (FK), `storage_key`, `alt_text` (required, WCAG 2.2 AA), `width`, `height`, `sort_order`, `is_cover` (partial UQ: at most one live cover).

### 8.4 Seat maps (Catalog DB)

- **`seat_maps`**: `id` (PK), `venue_id` (FK), `name`, `version` (`smallint`, UQ with `venue_id`, `name`), `based_on_id` (`uuid`, no FK), `status` (`DRAFT`, `PUBLISHED`, `ARCHIVED`), `width`, `height`, `background_image_key`, `capacity`, `published_at`.
- **`seat_map_sections`**: `id` (PK), `seat_map_id` (FK), `name` (UQ per map live), `kind` (`SEATED`, `STANDING`, `FEATURE`), `capacity` (required iff `STANDING`), `outline` (`jsonb`), `sort_order`.
- **`seat_map_seats`**: `id` (PK), `section_id` (FK), `row_label`, `seat_number`, `x`, `y` (`real`), `is_accessible`, `is_restricted_view`. UQ (`section_id`, `row_label`, `seat_number`) live.

### 8.5 Genres and performers (Catalog DB)

- **`genres`**: `id` (PK), `name`, `slug` (UQ live).
- **`performers`**: `id` (PK), `name`, `slug` (UQ live), `bio`, `image_key`.

### 8.6 Users (Identity DB)

- **`users`**: `id` (PK, JWT `sub`), `email` (UQ live), `name`, `phone` (nullable, UQ live), `sms_opt_in`, `role` (`FAN`, `ADMIN`), `tokens_valid_after` (`timestamptz`). Published to regional read DBs via MSK.
- **`user_credentials`**: `id` (PK), `user_id` (UQ, FK → `users`), `password_hash` (`text`, Argon2id), `email_verified_at`. **Never** published to read DBs; read locally from regional Identity DB copy.

### 8.7 Events and tickets (Regional write shard)

- **`events`**: `id` (PK), `cell` (`text`: `us`, `eu`, `ap`; carried in URLs), `slug` (UQ live), `title`, `description`, `genre_id` (FK), `venue_id` (FK), `seat_map_id` (FK), `starts_at`, `ends_at`, `doors_open_at`, `status` (`DRAFT`, `PUBLISHED`, `PAUSED`, `CANCELLED`, `ENDED`), `on_sale_at`, `published_at`, `max_tickets_per_fan` (default 8), `hold_minutes` (default 10), `cover_hue`. Indexes: (`status`, `published_at` desc), (`starts_at`), (`venue_id`), (`genre_id`).
- **`event_performers`**: `id` (PK), `event_id` (FK), `performer_id` (FK), `billing_order`, `role` (`HEADLINER`, `SUPPORT`). UQ (`event_id`, `performer_id`) live.
- **`event_tiers`**: `id` (PK), `event_id` (FK), `name` (UQ per event live), `description`, `color`, `price_cents` (CHECK ≥ 0), `currency`, `capacity`, `sort_order`.
- **`tickets`**: `id` (PK), `event_id` (FK), `tier_id` (FK), `section_id` (FK), `seat_id` (FK, nullable for GA), `status` (`AVAILABLE`, `BLOCKED`, `HELD`, `SOLD`), `booking_id` (FK → `bookings`).
  - Constraints: UQ (`event_id`, `seat_id`) live where `seat_id IS NOT NULL`; CHECK `booking_id` empty iff `AVAILABLE`/`BLOCKED`.
  - Indexes: (`event_id`, `tier_id`, `status`); (`tier_id`, `id`) where `AVAILABLE` and `seat_id IS NULL`; (`booking_id`) where set.

### 8.8 Bookings (Regional write shard)

- **`bookings`**: `id` (PK, hold id), `reference` (UQ all rows, `DHM-` + 6 chars), `event_id` (FK), `user_id` (`uuid`, no FK), `buyer_name`, `buyer_email`, `status` (`HELD`, `CONFIRMED`, `EXPIRED`, `RELEASED`), `ticket_count` (CHECK 1–8), `amount_cents`, `currency`, `expires_at`, `extension_count` (CHECK 0–2), `active_payment_id` (FK → `payments`), `closed_at`, `tickets_sent_at`.
  - Constraints & indexes: partial UQ (`event_id`, `user_id`) where `HELD`; (`expires_at`) where `HELD`; (`user_id`, `created_at` desc) where `CONFIRMED`.
- **`booking_items`**: `id` (PK), `booking_id` (FK), `ticket_id` (FK), `tier_id` (FK), `price_cents`. UQ (`booking_id`, `ticket_id`). Index: (`ticket_id`).

### 8.9 Payments (Regional write shard)

- **`payments`**: `id` (PK, provider idempotency key), `booking_id` (FK), `event_id`, `user_id` (no FK), `attempt_number` (CHECK 1–3, UQ with `booking_id`), `idempotency_key` (UQ all rows), `status` (`INITIATED`, `PROCESSING`, `SUCCEEDED`, `FAILED`, `REQUIRES_REFUND`, `REFUNDED`), `provider`, `provider_payment_id` (UQ with `provider`), `amount_cents`, `currency`, `failure_reason`, `refund_idempotency_key` (UQ), `completed_at`.
  - Constraints & indexes: partial UQ (`booking_id`) where `INITIATED`/`PROCESSING`; partial UQ (`booking_id`) where `SUCCEEDED`; (`created_at`) where `INITIATED`; (`provider`, `created_at`).
- **`payment_provider_events`**: `id` (PK), `provider`, `provider_event_id` (UQ with `provider`), `payment_id` (FK), `type`, `payload_sha256`, `received_at`.

### 8.10 Records and jobs (Regional write shard & Catalog DB)

- **`seat_history`**: `id` (PK), `event_id` (FK), `booking_id` (FK), `ticket_id` (FK), `action` (`HELD`, `EXTENDED`, `CONFIRMED`, `EXPIRED`, `RELEASED`, `BLOCKED`, `UNBLOCKED`), `reason`, `actor`, `expires_at`, `payment_id` (FK). CHECK: exactly one of `booking_id` and `ticket_id` is set. Indexes: (`event_id`, `created_at`), (`booking_id`).
- **`outbox`**: `id` (PK), `job` (`SEND_TICKETS`, `REFUND` in shards; `COPY_TO_SHARDS` in Catalog DB), `subject_id` (UQ with `job`), `payload` (`jsonb`), `sent_at`, `send_attempts`. Index: (`created_at`) where `sent_at IS NULL`.

---

## 9. How the schema enforces the rules

### 9.1 Rule → constraint

| Rule | Enforced by |
|---|---|
| A seat exists once in a seat map | UQ (`section_id`, `row_label`, `seat_number`) |
| A seat has one ticket per event | UQ (`event_id`, `seat_id`) |
| A ticket is never sold twice | Single `tickets.booking_id` column + conditional update verifying exact row count |
| One active hold per fan per event | Redis hold script at Reserve; partial UQ on `bookings` (`event_id`, `user_id`) where `HELD` |
| A retry never makes a second booking or charge | `bookings.id` = hold id, UQ `payments.idempotency_key`, payment id as provider idempotency key |
| At most 3 payment attempts | CHECK `attempt_number` 1–3 + UQ (`booking_id`, `attempt_number`) |
| One payment in progress, one success per booking | Partial UQs on `payments` |
| A webhook is applied once | UQ (`provider`, `provider_event_id`) |
| At most 8 tickets per fan per event | Checked in Redis at Reserve and in checkout transaction (serialized by one-`HELD`-booking UQ) |
| At most 2 extensions | CHECK `extension_count` 0–2 |
| Ticket state is consistent | CHECK linking `status` and `booking_id` |
| A job is written once | UQ `outbox` (`job`, `subject_id`) |
| One account per e-mail and phone | UQ on `users` (`email`) and (`phone`) in the dedicated Identity DB |
| A booking's buyer is a real user | `user_id` extracted strictly from signed JWT; nightly audit on read DB |

### 9.2 "Free" in one place

A ticket is free when `status = 'AVAILABLE'`, or `status = 'HELD'` by a booking still in `HELD` whose `expires_at` has passed and `active_payment_id IS NULL`. Checkout, Redis rebuilds, counts, and release jobs all share this exact condition in the shared seat module.

### 9.3 Counts

Counts per tier and "sold out" are queried from `tickets` on the regional read database (through its Reader Endpoint) using the (`event_id`, `tier_id`, `status`) index and cached at CloudFront for 1 second. Live event-page free counts come from the regional seat-cache Redis.

---

## 10. Open questions

| # | Question | Leaning |
|---|---|---|
| 1 | **Event URLs:** `/events/<region>/<slug>` (`us`, `eu`, `ap`)? | Yes (§4.4) |
| 2 | **Admin panel:** separate `apps/admin`, or `/admin` inside `apps/web`? | Separate app, served under `/admin/`: isolated bundle, auth, and deploy |
| 3 | **Images locally:** MinIO in Compose, or nginx folder? | MinIO: identical S3 API to production |
| 4 | **Coordinates:** plain columns or PostGIS? | Plain columns until "near me" radius search is needed |
| 5 | **Price changes:** allowed after sales start? | No; `booking_items` freeze price either way |
| 6 | **Cities:** added by admins or seeded from GeoNames? | Added by admins with geocoder suggestions |
| 7 | **Contact form:** store messages or e-mail only? | Out of scope until `notification-service` exists |
| 8 | **Partitioning** `seat_history`, `payments`, `bookings` by month | Defer until S3 archiving is built |
| 9 | **Personal data residency:** `users` and buyer fields replicate globally (GDPR, India's DPDP Act) | Application-level column encryption using a KMS key per user's home region + keyed e-mail hash for sign-in lookups |
| 10 | **Copies in shards:** written by the api-gateway's admin catalog operations or subscribed via MSK? | The api-gateway: shards hold only what their events use, and event setup never waits on async lag |

---

## 11. Build order

1. **Places and venues** (`countries`, `cities`, `venues`) in Catalog DB, seeded with initial venues.
2. **Seat maps** (`seat_maps`, `seat_map_sections`, `seat_map_seats`), seeded with one published map per venue (VIP rows A–B, Front Row rows C–G, standing floor of 300).
3. **Catalog & events** (`genres`, `performers`, `events`, `event_performers`, `event_tiers`, generated `tickets`).
4. **Users** (`users`, `user_credentials`) in Identity DB: sign-up and sign-in with signed ES256 session tokens.
5. **Reserve and checkout:** Redis hold script, then checkout transaction (`bookings`, `booking_items`, `seat_history`), tested with concurrency suites (2 fans / 1 seat, 500 fans / 100 GA tickets, Redis failover before checkout).
6. **Payments** (`payments`, `payment_provider_events`, `outbox`) + 100 ms LSN poller against the PSP simulator.
7. **Admin panel:** seat-map designer, then event setup with `venue_images` and `event_images`.
8. Drop the placeholder `greetings` table.