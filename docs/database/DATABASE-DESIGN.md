# Dhoomdhaam — Database Design

> The data flow and the relational schema behind the catalog, the venues' seat maps and every hold, checkout, sale and release. It turns [README §5](../../README.md#5-data--double-booking) and the service designs ([api-gateway](../services/api-gateway.md), [payment-service](../services/payment-service.md), [worker-service](../services/worker-service.md)) into tables, constraints and indexes. Part of the [Dhoomdhaam architecture](../../README.md).

| | |
|---|---|
| **Status** | Draft v2.6 for discussion · 2026-12-14 |
| **Store** | PostgreSQL 18: Aurora PostgreSQL 18.6.2 in production, `postgres:18.6` locally; Drizzle ORM in `packages/db`, with one client per database: `catalogDB` for the catalog database and `db` for the write shard |
| **Scope** | Places and venues, seat maps and the admin tools that build them, the catalog, users, bookings, payments, seat history and the outbox; the three kinds of database (the catalog database, write shards, read databases), which one holds each table and how rows reach the others. Redis, SQS, S3 and Centrifugo state are listed only to show what is *not* in the database; Redis itself is designed in [REDIS-DESIGN.md](../redis/REDIS-DESIGN.md) |

**Contents:** [1. Principles](#1-principles) · [2. What lives where](#2-what-lives-where) · [3. The databases](#3-the-databases) · [4. Key decisions](#4-key-decisions) · [5. Entities](#5-entities) · [6. Data flow](#6-data-flow) · [7. Admin: building a seat plan](#7-admin-building-a-seat-plan) · [8. Schema](#8-schema) · [9. How the schema enforces the rules](#9-how-the-schema-enforces-the-rules) · [10. Open questions](#10-open-questions) · [11. Build order](#11-build-order)

---

## 1. Principles

1. **The database is final.** The cell's Redis decides who holds a seat; a conditional update in the writer, when the fan pays, decides who gets it. Every guarantee that matters (one owner per ticket, one active booking per fan per event, no second charge) is also a database constraint.
2. **Layout and inventory are separate.** A venue's seat map describes the room once. Each event gets its own ticket rows generated from it: one per seat and one per standing place.
3. **Expired means free.** A booking in `HELD` stores its expiry time. Its tickets count as free the moment that time passes with no payment in progress, before any job has run.
4. **Money records are never deleted.** Bookings, payments and history end in a status. Soft delete is for what admins manage: places, venues, seat maps, performers, events.
5. **Background work goes through the outbox.** A follow-up job is a row committed with the change that needs it.
6. **A user is written once, in the catalog database, and named by id everywhere else.** Every region reads users from its copy of the catalog database; shards store the user's id, taken from the signed session token, with no foreign key (§3.7).
7. **Integer cents, UTC times, UUIDv7 keys.** Keys never collide across shards, so every shard merges into one read database as it is. Prices are recorded with the hold at Reserve and copied onto the booking at checkout, so a later price change never alters a booking.
8. **A hold reaches the database only when its fan pays.** Until then it lives in the cell's Redis. Checkout, the first Pay, writes it as a booking in `HELD` with the hold's id.
9. **Written in one database, read everywhere.** Global data (places, venues, seat maps, performers, users) is written in the one catalog database, which has a read-only copy in every region. Each cell's database is the write shard for its events: it holds only them, plus copies of the catalog rows they use. Every region's read database merges every shard and the catalog database (§3).

---

## 2. What lives where

| Data | Store | Why not the database |
|---|---|---|
| Places, venues, seat maps, genres, performers, users, events, tickets, bookings, payments, seat history, outbox | **PostgreSQL**, three kinds of database (§3): writes go to the catalog database or the event's write shard, reads to the region's read database (locally, one primary and its replica) | — |
| Venue, event and performer images | S3 (locally an S3-compatible store); the database keeps each object's key | Large files; served from the CDN |
| The fan's seat-map layout for a published event | Built from the database at publish; cached at the edge by version | Fixed once the event is published, so it can be cached for long |
| Holds not yet paid for: each hold's fan, tickets, prices and expiry; its seats; GA pools; the index of holds by expiry | Redis (the cell's) | Settles races in ~1 ms and keeps Reserve off the database; rebuilt from `tickets` and `bookings`, except holds that never reached Pay |
| Sold seats, and the tickets each fan has bought per event | Redis (the cell's) | So Reserve can refuse a sold seat and check the 8-ticket limit without the database; rebuilt from `tickets` and `bookings` |
| Idempotency keys (24 h), one-action-at-a-time locks | Redis (the cell's) | Fast repeat check; `bookings.id` (the hold's id) and the unique key on `payments` are the backstop |
| Payment status for polling | Redis (the cell's, read from its copy in the fan's region) | ~2 ms polls; `payments` is the fallback |
| Waiting room and admission | Redis + signed tokens held by the app | Order survives Redis loss through the tokens |
| Each event's seat state (held, sold and blocked seats, free counts, sequence number) and its seat stream of changes | Redis (the cell's, copied to every region by Global Datastore) | Incremented on every change; a row per event would be a hot row. Snapshots and live seat maps read it in the fan's own region; it includes holds in no database yet |
| Hold timers, ticket and refund jobs | SQS (locally, the local queue) | Fed from each hold's expiry at Reserve and from `outbox` |
| Channel history for reconnects, and the seat-feed relay's position in each seat stream | Centrifugo's Redis | Short-lived, display only |

---

## 3. The databases

Locally, one Postgres server holds two databases, the catalog database and one write shard, with a streaming replica for reads. In production, writes are **sharded by event location** and **every region reads everything** ([README §3.2](../../README.md#32-cells-write-shards-and-read-databases)). That takes three kinds of PostgreSQL database, and each table's rows are written in exactly one of them:

```mermaid
flowchart LR
  CS["catalog-service<br/>(admin panel)"]
  ID["identity service"]
  BS["payment-service<br/>worker-service"]
  CAT[("Catalog database<br/>one writer, us-east-1")]
  CC[("Catalog copies<br/>read-only, every region")]
  SH[("Write shards<br/>one per cell")]
  RD[("Read databases<br/>one per region")]
  CS -->|"places, venues, seat maps,<br/>genres, performers"| CAT
  ID -->|"sign-ups, profile and<br/>password changes"| CAT
  CAT -->|"Aurora Global Database"| CC
  CC -->|"read at sign-in"| ID
  CS -->|"events, tiers, tickets"| SH
  CAT -.->|"copies of the rows each<br/>event uses, same ids"| SH
  BS -->|"bookings, payments,<br/>seat history"| SH
  CAT -->|"logical replication"| RD
  SH -->|"logical replication,<br/>own tables only"| RD
  RD --> Q["Every query in the region"]
```

### 3.1 Three kinds of database

| Database | How many | Holds | Written by |
|---|---|---|---|
| **Catalog database**: the global data every shard and region uses | One writer, in us-east-1, with readers there and a read-only copy in eu-central-1 and ap-south-1 (Aurora Global Database). The eu-central-1 copy is also its failover copy | `countries`, `cities`, `venues`, `venue_images`, `seat_maps`, `seat_map_sections`, `seat_map_seats`, `genres`, `performers`, `users`, `user_credentials`, and an `outbox` for copy jobs | catalog-service, from the admin panel; the identity service (sign-up, profile and password changes) |
| **Write shard**: the database of one cell, the self-contained copy of the booking back end that sells an event's tickets | One per cell: six today (us-1, us-2, eu-1, eu-2, ap-1, ap-2) | Its cell's `events`, `event_performers`, `event_images`, `event_tiers`, `tickets`, `bookings`, `booking_items`, `payments`, `payment_provider_events`, `seat_history` and `outbox`. Also copies of the catalog rows its events use (§3.3) | catalog-service (event setup); payment-service and worker-service (checkout, sales, expiry), in the cell's active region |
| **Read database** | One per region: three | Every table of the catalog database and of every shard, merged (§3.4) | Logical replication only; read-only to the app |

- **Failover copies.** Each shard, and the catalog database, has one failover copy in its failover region (Aurora Global Database), under a second behind. A sale is confirmed once it is there, and if the home region is lost, the copy is promoted to writer; no row records where a cell is active, so no data changes ([README §3.3](../../README.md#33-zones-regions-and-failover)).
- **Who reads which.** Every query in a region reads its read database. The writers read only their own database: catalog-service the catalog database, to edit and to copy; checkout, Pay, webhooks and expiry the event's shard. The identity service reads users at sign-in from its region's copy of the catalog database.

### 3.2 The catalog database is not a shard

- A shard is one piece of a dataset split by a key. The write shards all have the same tables, each for a different set of events, and an event's cell names its shard.
- The catalog database has different tables, isn't split by any key, and is the only database that writes them. It is the one **unsharded** database (Vitess calls this an unsharded keyspace, Citus reference tables).
- It is global because every shard needs the same places, seat maps and performers, and every region the same users: each is written once, in one place, so names have one spelling and an e-mail one account.
- It is run like a shard: one writer, a read-only copy in every other region (one of them its failover copy), and a publication that every read database subscribes to.
- **If its writer is down,** admin edits and sign-ups wait until the eu-central-1 copy is promoted. Sign-ins go on from the copies, and selling and paying go on: the shards hold their own copies, and reads use the read databases.

### 3.3 An event lives in its shard, with copies of what it uses

The catalog database holds no events. When an admin sets up an event, catalog-service picks a cell in the region named by the venue's country (`countries.home_region`) and writes the event to that cell's shard: its performers, images and tiers, and the tickets generated from its seat map. From then on, every booking and payment for the event is written in the same shard; holds stay in the cell's Redis until Pay.

Each catalog row the event uses is **copied into the shard** in the transaction that stores the admin's choice, if the shard doesn't have it yet:

| Copied | When |
|---|---|
| The venue, with its city and country | The admin picks the venue |
| The published seat-map version, with its sections and seats | The admin picks the seat map; the event's tickets are generated from this copy |
| The genre and the performers | The admin picks them |

- **Same ids.** A copy keeps its original's id: `events.venue_id` in the shard holds the venue's id from the catalog database.
- **Written by id.** A copy is inserted, or updated only by a newer version, so copying twice is harmless.
- **Later edits.** An edit to a venue, city, country, genre or performer commits with a `COPY_TO_SHARDS` job in the catalog database's outbox. The job updates the copy in every shard that holds it, seconds later. Fans don't see the lag: they read the catalog's version through the read database.
- **Seat maps need no updates.** A published version never changes; a change is a new version, copied when an event picks it.
- **Not copied:** venue images, which booking never reads.
- **Never left dangling.** The catalog refuses to delete a venue or seat map that an event that hasn't ended uses (§4.5), so a copy's original never disappears.

### 3.4 How a read database is filled

Each region's read database subscribes, by PostgreSQL logical replication, to seven publications: the catalog database's and each of the six shards'. One database can subscribe to many publishers, and several of them can write the same table.

```mermaid
flowchart LR
  CAT[("Catalog database")] -->|"places, venues, seat maps,<br/>genres, performers, users"| RD
  US1[("Shard us-1")] --> RD
  US2[("Shard us-2")] --> RD
  EU1[("Shard eu-1")] --> RD
  EU2[("Shard eu-2")] --> RD
  AP1[("Shard ap-1")] -->|"its events, tickets,<br/>bookings, payments…"| RD
  AP2[("Shard ap-2")] --> RD
  RD[("Read database in us-east-1<br/>eu-central-1 and ap-south-1<br/>get the same seven feeds")]
```

- **Every shard writes the same tables.** All six send their `bookings` into the read database's one `bookings` table. Rows never collide, because every key is a UUIDv7 made by the app (§4.4).
- **Each row arrives once.** A shard publishes only the tables it owns, never its copies; the originals come from the catalog database.
- **Password hashes stay out.** The catalog database publishes `users` but never `user_credentials`; sign-in reads those from the region's copy of the catalog database.
- **About a second behind** each source. A read database shapes what fans see, never who gets a seat.
- **Schema changes** are backward compatible and reach the read databases before the shards, so a read database always accepts the rows a shard sends.

### 3.5 Joins and foreign keys

PostgreSQL can't join or point a foreign key across databases, even two on one server, and these are separate Aurora clusters, often in different regions. So **no query crosses databases**: each runs in one database that already holds every row it needs.

| Query | Runs on | Catalog rows come from |
|---|---|---|
| Browse, search, event page, counts, my bookings, reports | The region's read database | Logical replication from the catalog database |
| Admin edits to places, venues, seat maps, genres, performers | The catalog database | It owns them |
| Event setup, checkout, Pay, webhooks, expiry | The event's write shard | The shard's copies |
| Sign-in | The region's copy of the catalog database | It holds every user |
| Sign-up, profile and password changes | The catalog database's writer | It owns them |

Foreign keys are enforced inside each database:
- **Catalog database:** between its own tables (venue → city → country; seat → section → seat map → venue).
- **Write shard:** between its own tables, and to its copies. `events.venue_id` and `tickets.seat_id` point at the shard's copies, so a shard refuses an event or ticket that names a row it doesn't hold.
- **Users:** `user_id` on bookings and payments has no foreign key, because the user's row is in the catalog database. It is taken only from the verified session token, so it names a real user, and a nightly audit on the read database checks it (§3.7).
- **Read database:** declared, but not checked on rows that arrive by logical replication. Feeds arrive in no fixed order, so an event can land a moment before its venue; every row was checked by the database that wrote it.
- **Between databases:** none. The copy rules in §3.3 keep a shard's copies matching their originals.

### 3.6 Duplicated data

Every row is written in exactly one database. Every other copy is read-only, keeps the same id and is refreshed from its source, so a copy can lag but never becomes a second truth.

| Copy | Of | Written by | Why |
|---|---|---|---|
| Catalog rows in a shard | Only what that shard's events use | catalog-service | Foreign keys, and a booking path that never leaves the shard |
| Buyer's name and e-mail on a booking | The user's row | Checkout, from the session token | Tickets are sent with no lookup in another region; the booking keeps who bought it |
| Each region's read database | Every shard and the catalog database | Logical replication | Every region reads everything, in one query |
| Failover copy | One shard, or the catalog database | Aurora Global Database | Promoted if its region is lost |
| Catalog copy in each region | The whole catalog database, users and password hashes included | Aurora Global Database | Sign-in reads locally; the eu-central-1 copy is also the failover copy |
| Price on the booking | The tier's price at Reserve | Checkout | Frozen on purpose: a later price change never alters a booking |

- **Size.** Venues, places, genres and performers are a few kilobytes each. The largest copy, a seat map, is about the size of one event's tickets at that venue: a 50,000-seat stadium with 20 events in one shard has a million ticket rows and 50,000 copied seats. Copies add a few percent to a shard.
- **The alternative** is reading the catalog database during checkout: an ocean round trip for most shards, no foreign keys, and no sales while the catalog database is down.

### 3.7 Users

Dhoomdhaam runs its own identity service in every region, with no external identity provider. Users are global, like venues: a fan signs up once and buys tickets in any region. So users live in the catalog database, with its one writer, and every region reads them from its own copy:

| Step | Where | What happens |
|---|---|---|
| **Sign-up** | The catalog database's writer, in us-east-1 | One transaction writes `users` (e-mail, phone, name, role) and `user_credentials` (the password hash). The unique keys on e-mail and phone reject a duplicate, even when two regions sign up the same e-mail at the same moment. The response carries the session token, so the fan is signed in at once, without waiting for the copies |
| **Every region has the user** | The region's copy of the catalog database, and its read database | The copy holds every user and password hash, under a second behind. The read database gets `users`, never `user_credentials`, by logical replication, so reports and "my bookings" join users with every shard's bookings in one query |
| **Sign-in** | The region the fan is in | The identity service reads the user and password hash from the region's copy of the catalog database, and signs a short-lived session token (ES256) with the region's replica of a multi-region KMS key. Nothing is written, and nothing crosses an ocean |
| **Every request** | Every api-gateway and service | Checks the token's signature locally with the public key, and takes the user id only from the token, never from the request body |
| **Profile or password change** | The catalog database's writer | A password change also moves `tokens_valid_after`, so older tokens can't be renewed |
| **Buying in another region** | The event's shard | A Mumbai fan buys a New York ticket: us-1 writes the booking with the user id, name and e-mail from the token. Nothing is read from another region |
| **Nightly audit** | Each read database | Reports bookings and payments whose user id has no `users` row |

- **No foreign key across databases is needed.** Double-booking is stopped inside the event's shard by each ticket's single owner and the unique keys (§9.1), none of which involve `users`. Only the identity service holds the signing key, so a verified token always names a user it created.
- **Only sign-ups and profile changes cross to us-east-1,** once per change: one ocean round trip from Europe or Asia. Sign-ins and every request stay in the fan's region.
- **Failures.** If the catalog database's writer is lost, sign-ups and profile changes wait until the eu-central-1 copy is promoted; sign-ins, renewals and sales go on. Signed-in fans keep their tokens, renewed in any region.
- **Personal data reaches every region** through the copies and the read databases (§10, question 11).

---

## 4. Key decisions

### 4.1 Tickets are generated from the seat plan, not appended when a seat is picked

There are two ways to store what is for sale. Both need a proper seat plan; they differ only in whether a per-event row exists before anyone buys. Either way, the Redis hold settles races first; the database claim at checkout is what makes them final.

- **A. Pre-generated inventory (chosen).** When an event is set up, one `tickets` row is created for every seat in its seat map and for every place in a standing area, all `AVAILABLE`. Checkout changes existing rows: `AVAILABLE` → `HELD` → `SOLD`.
- **B. Append on selection.** Only the seat plan exists. Checkout inserts a row for each chosen seat, and a unique index on (event, seat) over active rows stops a second one.

B works for numbered seats but breaks down everywhere else:

| | A. Pre-generated (chosen) | B. Append on selection |
|---|---|---|
| **Two fans, one seat** | A conditional update of one existing row: the second finds it taken | The unique index makes the second insert wait for the first, then fail. Works |
| **General Admission** (no seat number) | Each checkout takes its *n* GA rows, skipping rows other transactions have locked: parallel fans get different rows and nobody waits | Checkout must check "held + sold < capacity". Under normal isolation, two checkouts both see 299 of 300 taken and both insert: **an oversell**. Preventing it means one shared row per tier that every GA checkout queues behind, or serializable transactions that fail and retry under load |
| **A booking that expired, before any job runs** | Its tickets are claimable through one condition | Its rows still occupy the unique index; every checkout must first find and close them |
| **Seat map, counts, "sold out"** | Read rows by status | Seat plan minus active rows, on every read |
| **Audit:** available + held + sold = capacity | Every ticket is a row that can be counted | "Available" is only what is missing, so a lost row can't be detected |
| **Seats not for sale** (camera, sound desk, companion seats) | Status `BLOCKED` on the row | Another table |
| **Tier of each seat for this event** | `tier_id` on the row | Another per-event mapping table |
| **Rebuilding Redis after a failover** | Read the rows | Recompute from the plan and the rows |
| **Cost** | Rows exist before sales: a 50,000-place stadium is 50,000 rows, a few MB, created in seconds when the event is set up | No rows until sales |

One model for seats and GA keeps one claim, one release and one audit. Option B's appended rows still exist in this design: every checkout appends a `bookings` row and its `booking_items`. What is pre-generated is only the slot each ticket occupies, which one booking at a time can own.

### 4.2 Tickets and bookings are different things; holds and bookings are one

**Tickets and bookings are not duplicates.** A ticket is *inventory*: one seat or standing place at one event. It exists before anyone buys, and its row is reused when a hold expires and someone else takes it. A booking is an *order*: one checkout by one fan, with its reference, payment, total and delivery. They relate like a shop's stock and its orders.

> Alice buys A1, A2 and two GA places for $220. That is **4 `tickets` rows**, each now `SOLD` and pointing at her booking, and **1 `bookings` row**: `DHM-7K2Q9X`, her payment, $220, tickets e-mailed at 10:02.

Putting the booking's facts on the tickets instead would:
- repeat the reference, payment, total and e-mail status on every ticket of the order (up to 8), and every change would have to update all of them in step;
- leave no single row to find the order by, while the contact form, the payment provider's metadata, refunds and "my bookings" all work per order, not per seat;
- lose what a hold had once its tickets are taken by someone else after it expires.

**Holds and bookings are one table.** A hold lives in the cell's Redis until its fan pays. Checkout then writes it as a booking in `HELD`, with the hold's id, and the same row runs on to `CONFIRMED`, `EXPIRED` or `RELEASED`. A separate holds table would copy the booking's fan, event, tickets and amount, joined one to one. Each ticket has a single owner column, `booking_id`.

The ticket keeps its own `status` even though the booking has one: the claim is a check-and-set on the ticket row itself, and `AVAILABLE` and `BLOCKED` exist without any booking.

### 4.3 Places, venues, performers and genres are tables

- **Countries and cities** are tables, and venues point at a city. Every place has one spelling, so filters and search ("events in Kathmandu") work. The city carries the IANA time zone that event times are shown in. The country carries the AWS region whose cells, and so whose write shards, host its events, so catalog-service places a new event from data, not code.
- **Venues** have a description, an image gallery, a full address and coordinates. The app shows the venue on a map and links to directions. In the admin panel, the address is geocoded to a pin that the admin can drag to the exact entrance.
- **Coordinates** are two `numeric(9,6)` columns (about 0.1 m precision), enough for pins and directions. PostGIS is only needed for "venues near me" radius searches.
- **Title, performers and genre are separate.** `title` is a column on `events`. Genres are a table, a fixed list for filters (no "Hip hop" next to "Hip-Hop"). Performers are a table linked through `event_performers`: a festival has many acts in billing order, an artist plays many events, and fans search by artist. The headliner (billing order 1) is what event cards show.
- **Images** are stored in S3. The database keeps each image's object key, alt text, size, order and whether it is the cover.

### 4.4 UUID primary keys

- **Every primary key is a UUID**, link tables included (`event_performers`, `booking_items`).
- **Version 7 UUIDs.** They are time-ordered, so new rows land at the end of the index the way a sequence does. Random (v4) UUIDs scatter inserts across the whole index, which slows bulk inserts such as 50,000 tickets.
- **Generated by the app, with `uuidv7()` as the column default.** PostgreSQL 18 (Aurora PostgreSQL 18.6.2) has `uuidv7()` built in, so rows written by plain SQL (seeds, backfills) get the same time-ordered keys and the same fast B-tree and heap inserts. App-made ids let the seat-map editor create seats while the admin draws, and let a retry carry the same id.
- **Merge-safe.** No two shards can make the same key, so every shard's rows merge into each region's read database as they are, with no prefix or remapping. An auto-incrementing key would make shard us-1's booking 101 overwrite ap-1's booking 101 there.
- **Cost:** 16 bytes instead of 8 per key, negligible at this scale.
- **The shard is in the URL, not the id.** Public URLs and booking calls carry the event's cell, and so its write shard, for example `/events/us-1/himalayan-echoes-kathmandu`, so the edge and the one app image in every region route without a lookup, as a shard prefix in the id (`evt_us1_…`) would. The id stays a plain UUIDv7. The gateway refuses a request whose cell doesn't match the event's `cell`, as it already refuses misrouted writes.

### 4.5 Soft delete

Every table has `created_at`, `updated_at` and `deleted_at`. What a deletion means depends on the group:

| Group | Tables | How `deleted_at` is used |
|---|---|---|
| **Managed by admins** | `countries`, `cities`, `venues`, `venue_images`, `seat_maps`, `seat_map_sections`, `seat_map_seats`, `genres`, `performers`, `events`, `event_performers`, `event_images`, `event_tiers` | The normal way admins remove things. The app refuses to delete a venue or seat map used by an event that hasn't ended, or an event with sales; such an event is `CANCELLED` instead |
| **Inventory** | `tickets` | Only a draft event's tickets, when its seat map is changed and they are generated again. Never once the event is published |
| **Money and records** | `bookings`, `booking_items`, `payments`, `payment_provider_events`, `seat_history`, `outbox` | Never set. These rows end in a status; a hidden booking or payment would break reconciliation, the audit and the 7-year retention |
| **Personal data** | `users`, `user_credentials`, and the buyer fields on `bookings` | An erasure request overwrites the personal fields, including the name and e-mail on the user's bookings in every shard, with anonymous values and sets `deleted_at`. A soft delete alone keeps the data, which GDPR and India's DPDP Act don't allow |

Rules that follow from soft delete:
- **Every read filters out deleted rows.**
- **Two kinds of unique constraint.** Names and slugs are unique among live rows only (partial unique indexes), so a deleted venue's slug can be reused. Integrity keys (idempotency keys, booking references, provider event ids, payment attempt numbers) are unique across all rows, deleted or not, so a deletion can never let a duplicate through.
- **Foreign keys can't stop a soft delete** of a parent that still has live children, so the app checks before deleting. Every foreign key restricts hard deletes.
- **Housekeeping still removes rows,** but only rows that are done with. The nightly archiving moves past events' bookings, payments and history to S3, where they are kept for 7 years. Sent outbox entries are removed after 7 days. Without this, the hottest tables and their indexes would grow forever.

---

## 5. Entities

Each diagram is one database (§3.1). A read database holds both together, with the catalog's originals in place of a shard's copies.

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
  USER ||--|| USER_CREDENTIAL : "password hash"
```

Genres, performers and users have no keys to the other catalog tables: the events and bookings that point at them are in the shards. The `outbox` (copy jobs) has no keys.

### 5.2 Write shard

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

Entities ending in `_COPY` are the shard's copies of catalog rows (§3.3): they keep the originals' ids and hold only what this shard's events use. A booking names its buyer by id only, so no user appears here: users are in the catalog database (§3.7). The `outbox` has no keys and is left out.

| Group | Tables | Database | Written by |
|---|---|---|---|
| **Places** | `countries`, `cities`, `venues`, `venue_images` | Catalog | Admin panel through catalog-service (locally: seed and admin procedures on the api-gateway) |
| **Seat maps** | `seat_maps`, `seat_map_sections`, `seat_map_seats` | Catalog | Admin panel: seat-map designer |
| **Genres and performers** | `genres`, `performers` | Catalog | Admin panel |
| **Users** | `users`, `user_credentials` | Catalog | Identity service: sign-up, profile and password changes (locally: mocked users) |
| **Events** | `events`, `event_performers`, `event_images`, `event_tiers`, `tickets` (generated) | Write shard | Admin panel: event setup, through catalog-service |
| **Booking** | `bookings`, `booking_items`, `tickets` (status changes) | Write shard | payment-service (checkout, confirm, release after the third failed payment), worker-service (extend, expire). The api-gateway's holds stay in Redis until checkout |
| **Payments** | `payments`, `payment_provider_events` | Write shard | payment-service |
| **Records and jobs** | `seat_history`, `outbox` | Write shard; the catalog database has its own `outbox` | Every writer, in the same transaction as the change |

In the local slice, payment-service, worker-service, catalog-service and the identity service don't exist yet: the api-gateway (and a local job runner) play their parts against the same tables.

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

Before checkout, a hold exists only in the cell's Redis: it holds its seats for 10 minutes from Reserve and then expires by itself, leaving no row. Payments follow the state machine in [payment-service §2](../services/payment-service.md#2-payment-state-machine): `INITIATED`, `PROCESSING`, `SUCCEEDED`, `FAILED`, `REQUIRES_REFUND`, `REFUNDED`.

### 6.2 Flows and the tables they touch

Every write is **one transaction** in one database: the catalog database for flows 1, 1b and 17, the event's write shard for the rest. "After commit" steps (Redis, publish, SQS) never run inside the transaction. Reserve writes only Redis.

| # | Flow | Reads | Writes (one transaction) | After commit |
|---|---|---|---|---|
| 1 | **Build a seat map** (admin) | `venues` | Catalog database: `seat_maps` (`DRAFT`), `seat_map_sections`, `seat_map_seats`. Publishing sets `PUBLISHED` and the capacity | — |
| 1b | **Edit a venue, city, country, genre or performer** (admin) | The row | Catalog database: the row, and an `outbox` row (`COPY_TO_SHARDS`) | The copy job updates the copy in every shard that holds it (§3.3) |
| 2 | **Set up an event** (admin) | The venue's published seat maps, `genres`, `performers` (catalog database) | The event's shard: copies of the venue, seat map, genre and performers it doesn't hold yet (§3.3); `events` (`DRAFT`), `event_performers`, `event_images`, `event_tiers`. Choosing the seat map generates `tickets` from its copy; painting tiers sets `tickets.tier_id`; blocking sets `BLOCKED` | — |
| 3 | **Publish an event** (admin) | Every ticket has a tier | `events` → `PUBLISHED`, `event_tiers.capacity` | The fan layout is built and cached by version; the cell's Redis gets the event's GA pools and blocked seats |
| 4 | **Browse** | `events`, `venues`, `cities`, `countries`, `genres`, headliners, counts per tier (read database) | — | Edge cache 1 s |
| 5 | **Event page** | Layout (cached long) and status snapshot (the event's seat state in the region's copy of the cell's Redis, §7.3) | — | App subscribes to `seats:<event>` |
| 6 | **Reserve** | — | Nothing: one Redis script holds the seats in the cell and appends "held" to the seat stream (§6.3) | SQS timer delayed to the hold's expiry |
| 7 | **Pay start** (the first is the checkout) | The hold (Redis); on a later attempt, the booking (row locked) and its payments | First attempt: `bookings` (`HELD`, id = the hold's id, buyer's id, name and e-mail from the session token) → `tickets` claimed → `booking_items` → `seat_history` → `payments` (`INITIATED`); see §6.3. Later attempts: `payments` (`INITIATED`, next attempt number). Both set `bookings.active_payment_id` | Provider call (outside any transaction) |
| 7b | — provider answered | — | `payments` → `PROCESSING` with the provider's reference | Redis status `PROCESSING` |
| 8 | **Webhook: success** | `payment_provider_events` (dedupe), booking (row locked) | Insert `payment_provider_events` → `payments` `SUCCEEDED` → the booking's `tickets` `SOLD` → `bookings` `CONFIRMED` → `seat_history` → `outbox` (send tickets) | Wait until the failover copy has the sale; the Redis sell script (status, sold seats, "sold" to the seat stream); SQS job |
| 9 | **Webhook: failure** | Same | `payments` `FAILED`, clear `active_payment_id`. On the third failure also: `tickets` `AVAILABLE`, `bookings` `RELEASED`, `seat_history` | Redis status; if released: the Redis free script (removes the hold, returns GA places, appends "freed") |
| 10 | **Late success** (booking already freed) | Same | `payments` `REQUIRES_REFUND` → `outbox` (refund). Selling the tickets changes no rows, which is how this case is detected | SQS job |
| 11 | **Hold timer / sweeper** | The booking with the hold's id (row locked; the sweeper skips locked rows); none means the hold never reached Pay | No booking: nothing. Expired, no payment: `tickets` `AVAILABLE`, `bookings` `EXPIRED`, `seat_history`. Payment still processing (fewer than 2 extensions): `expires_at` +5 min, `extension_count` +1, `seat_history` | The Redis free or extend script, which acts only if the hold still names it and appends "freed" or "extended"; send the timer again |
| 12 | **Refund job** | `payments` | `payments` `REFUNDED` | Refund e-mail |
| 13 | **Send tickets job** | `bookings`, `booking_items`, `tickets` | `bookings.tickets_sent_at` (only if still empty) | E-mail, SMS |
| 14 | **Outbox relay** | `outbox` where unsent | `outbox.sent_at` | SQS message |
| 15 | **Audit** (every minute) | Counts per tier against `event_tiers.capacity`, `HELD` bookings and `SOLD` tickets against Redis, payments stuck `INITIATED` | — (Redis is repaired from the database) | Pause the event and page on-call on a database mismatch |
| 16 | **My bookings** | `CONFIRMED` `bookings`, `booking_items`, seats, `events` (read database: every shard in one query) | — | — |
| 17 | **Sign up** | — | Catalog database: `users`, `user_credentials`; the unique keys reject a used e-mail or phone | Session token in the response; verification e-mail |
| 18 | **Sign in** | The user and password hash (the region's copy of the catalog database) | — | Session token |
| 19 | **User audit** (nightly) | Bookings and payments without a `users` row (read database) | — | Report to on-call |

### 6.3 Reserve and checkout in detail

**Reserve** is one atomic Redis script in the event's cell, all or nothing; nothing is written to the database:

1. **Claim the idempotency key.** A repeat gets the hold already taken.
2. **Check the fan's limits.** Refuse a second active hold for this event, and more than `max_tickets_per_fan` (8) counting the tickets the fan has already bought, which the sale adds to a per-fan count in Redis.
3. **Hold the seats.** Each chosen seat, only if it is neither held nor sold, naming the hold, until its expiry. For GA, take the requested number of ticket ids from the tier's pool.
4. **Record the hold:** its fan, tickets, the tiers' prices now and its expiry, and add it to the event's expiry index.
5. **Announce it.** Append "held", with the expiry and the event's next sequence number, to the event's seat stream, which every region's seat-feed relay reads.

If any seat is taken, nothing is held, and the fan gets "just taken" with the nearest free seats.

**Checkout**, the first Pay, is one transaction on the cell's writer. Before it, payment-service marks the hold as checking out in Redis, only while it is still valid. The transaction runs these steps in order:

1. **Close the fan's own stale booking.** If the fan has a `HELD` booking for this event whose time has passed with no payment in progress, mark it `EXPIRED` and free its tickets. Otherwise the one-active-booking index would block the fan until the sweeper ran.
2. **Check the ticket limit.** Add the ticket counts of the fan's `CONFIRMED` bookings for the event to the hold's count, and refuse above `max_tickets_per_fan` (8). This needs no extra table: the only way to add tickets for this fan is a new `HELD` booking, and the one-active-booking index lets only one exist at a time, so two parallel checkouts can't both pass the check.
3. **Insert the booking** as `HELD`, with the hold's id, a reference, the hold's expiry, ticket count and total. A primary-key violation means a retry: return the existing booking.
4. **Close expired owners.** If a chosen seat belongs to another booking that has expired with no payment in progress, lock that booking, mark it `EXPIRED` and record it in `seat_history`.
5. **Claim the tickets.** Update exactly the hold's ticket ids, only where the ticket is `AVAILABLE` or belonged to a booking closed in step 4. For a GA ticket that is gone (only after Redis lost a hold), take another free GA ticket of the tier, skipping rows other transactions have locked. If fewer rows change than requested, roll back and answer "just taken".
6. **Insert `booking_items`:** one per claimed ticket, with the price recorded in the hold.
7. **Record** `seat_history` (`HELD`).
8. **Insert the payment** as `INITIATED` and set `bookings.active_payment_id`.

**Lock order.** Every transaction locks booking rows before ticket rows, and several rows of one kind in ascending id order. Checkout, later Pays, webhooks, the timer and the sweeper all follow it, so they wait for each other instead of deadlocking.

### 6.4 Reads: the read database and Redis

| Read | Goes to | Why |
|---|---|---|
| Event list, event page, counts, my bookings, search, admin lists, reports | The region's read database (locally, the replica) | Display only; about a second behind; every shard in one database, so nothing is merged in the app |
| Seat-map status snapshot, free count per tier on the event page | The event's seat state in the region's copy of the cell's Redis | Includes holds that are in no database yet; under a second behind |
| Reserve, and the hold check at Pay | The primary of the cell's Redis, in its active region | Holds live there until checkout |
| Everything inside checkout, Pay, webhooks, expiry | The cell's writer | Must see the latest commit and take row locks |
| Has a sale reached a second region? | The cell's failover copy, else the next nearest read database | A sale is confirmed to the fan only once it is stored in two regions |
| Payment status poll | The region's copy of the cell's Redis, else the writer through payment-service | Read right after a write; a status not yet copied reads as processing |

---

## 7. Admin: building a seat plan

The admin panel is a separate React app (`apps/admin`, the same stack as `apps/web`) that calls admin-only procedures on the api-gateway, open only to users with the `ADMIN` role. In production these procedures belong to catalog-service, which writes places, seat maps, genres and performers to the catalog database, and each event to its shard (§3.3). The designer and the fan's seat map share one SVG seat-map component, so what the admin draws is exactly what fans see.

### 7.1 Seat-map designer (per venue)

A venue can have several seat maps (for example "Concert, end stage" and "Theatre, full house"), each versioned.

| Step | What the admin does | What is stored |
|---|---|---|
| **New map** | Names it, sets the canvas size, optionally uploads the venue's floor plan to trace over | `seat_maps` (`DRAFT`, version 1) |
| **Draw sections** | Draws rectangles or polygons and picks a kind: *seated*, *standing* (with a capacity) or *feature* (stage, sound desk, entrance: drawn but never sold) | `seat_map_sections` with their outline |
| **Add seats** | In a seated section, generates rows: number of rows, seats per row, row labels (A, B… or 1, 2…), numbering direction (left to right, right to left, odd and even sides), spacing and curve. Aisles are gaps. Then selects seats to move, delete or renumber, or to mark as wheelchair spaces or restricted view | `seat_map_seats` with their position. Only the resulting seats are stored, not the generator's settings |
| **Save** | Saves as often as wanted. The editor keeps its state and an undo history in memory and saves the whole draft in one call; seats carry ids made in the browser, so saving twice is harmless | Seats and sections upserted by id; removed ones get `deleted_at` |
| **Validate** | The editor flags duplicate seat labels, seats outside their section, standing sections without capacity, and a map with nothing to sell | — |
| **Publish** | Locks the map | `PUBLISHED`, `published_at`, `capacity` |
| **Change later** | "New version" copies the map as a draft. Events already using the old version keep it | A new `seat_maps` row with `based_on_id` |

A published map never changes, so every sold ticket keeps pointing at the layout it was sold on.

### 7.2 Event setup and pricing

| Step | What the admin does | What is stored |
|---|---|---|
| **Details** | Title, description, genre, performers (search or add, billing order, headliner), dates, venue (searched by city), images and a cover | `events` (`DRAFT`), `event_performers`, `event_images`, in the shard of a cell in the venue's region; copies of the venue, genre and performers (§3.3) |
| **Seat map** | Picks one of the venue's published seat maps | The seat map copied into the shard; `events.seat_map_id`; `tickets` generated from the copy: one per seat, and `capacity` per standing section. Picking another map later soft-deletes these and generates new ones |
| **Tiers** | Adds tiers with a name, short description, price and colour (VIP $100, Front Row $50, General Admission $10) | `event_tiers` |
| **Paint** | Clicks a section, drags across rows or lassoes seats, then picks a tier; a standing section takes one tier as a whole. Seats without a tier show hatched; a legend shows each tier's count and takings at full sale | `tickets.tier_id` |
| **Block** | Marks seats that are not for sale: camera positions, the sound desk's sightline, crew, companion seats | `tickets.status` = `BLOCKED` |
| **Rules** | Tickets per fan (8), hold time (10 minutes), on-sale time, waiting room on or off | `events` |
| **Publish** | Allowed once every ticket has a tier and the event has a cover image | `PUBLISHED`, `published_at`, `event_tiers.capacity`; the fan layout is built |
| **After publish** | Can block or release seats, and edit details and images. The seat map and tier assignment are fixed | `tickets.status` with `seat_history` rows; the Redis block script marks a blocked seat so Reserve refuses it, or frees a released one, and appends the change to the seat stream |

### 7.3 What the fan's seat map loads

| Part | Contents | Freshness |
|---|---|---|
| **Layout** | Sections with their outlines, seats with their position and label, and each seat's ticket id and tier; tiers with name, colour and price | Fixed once the event is published, so cached at the edge for long, keyed by version |
| **Status snapshot** | Held, sold and blocked ticket ids, the free count per tier, and the current sequence number | Read from the event's seat state in the region's copy of the cell's Redis, which includes holds not yet in any database; cached at the edge for 1 second |
| **Live changes** | Changed tickets only, grouped by new status, over the `seats:<event>` channel | 50–150 ms after each change near the venue, 100–350 ms on other continents (batched about every 100 ms, 200 ms under extreme load) |

Today's grid (rows A–G in aisle blocks, plus a standing floor) becomes one seat map in the seed, so the current page keeps working until the SVG renderer replaces it.

---

## 8. Schema

### 8.1 Conventions

| Topic | Choice |
|---|---|
| **Primary keys** | `id uuid`, UUIDv7, generated by the app, on every table including link tables (§4.4) |
| **Audit columns** | `created_at`, `updated_at` and `deleted_at` (`timestamptz`) on **every** table. Not repeated in the tables below |
| **Soft delete** | As in §3.5: reads filter deleted rows; names and slugs are unique among live rows; integrity keys are unique across all rows |
| **Status columns** | `text` with a CHECK listing the allowed values (typed as a union in Drizzle), not Postgres enums: adding or retiring a value is a plain backward-compatible migration |
| **Money** | `*_cents integer` with `currency char(3)`, always `USD` for now |
| **Time** | `timestamptz`, stored in UTC; shown in the time zone of the venue's city |
| **Database** | Each heading below names the database that writes its tables (§3.1). Locally, both databases are on one server |
| **Foreign keys** | Within one database only. In a shard, keys to `venues`, `seat_maps`, `seat_map_sections`, `seat_map_seats`, `genres` and `performers` point at the shard's copies (§3.5); `user_id` columns have no foreign key (§3.7). Restrict hard deletes everywhere |
| **Abbreviations** | PK primary key, FK foreign key, UQ unique |

### 8.2 Places (catalog database)

**`countries`**

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK |
| `iso_code` | char(2) | UQ; ISO 3166-1 alpha-2 (`NP`, `IN`, `US`) |
| `name` | text | |
| `home_region` | text | AWS region whose cells host this country's events (`us-east-1`, `eu-central-1`, `ap-south-1`; `local` locally) |

**`cities`**

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK |
| `country_id` | uuid | FK → `countries` |
| `name` | text | |
| `region` | text | State or province; nullable |
| `time_zone` | text | IANA zone (`Asia/Kathmandu`); event times are shown in it |

UQ (`country_id`, `region`, `name`) among live rows, with nulls not distinct, so two cities without a region still clash.

### 8.3 Venues (catalog database)

**`venues`**

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK |
| `city_id` | uuid | FK → `cities` |
| `name` | text | |
| `slug` | text | UQ among live rows |
| `description` | text | |
| `address_line1` | text | |
| `address_line2` | text | Nullable |
| `postal_code` | text | Nullable |
| `latitude` | numeric(9,6) | CHECK −90 to 90 |
| `longitude` | numeric(9,6) | CHECK −180 to 180 |

Index: (`city_id`).

**`venue_images`**, and **`event_images`** (in the write shard, §8.7) with the same shape:

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK |
| `venue_id` (or `event_id`) | uuid | FK → `venues` (or `events`) |
| `storage_key` | text | The object's key in S3 |
| `alt_text` | text | Required: the README commits to WCAG 2.2 AA |
| `width`, `height` | integer | Pixels |
| `sort_order` | smallint | |
| `is_cover` | boolean | At most one live cover per venue (partial UQ) |

### 8.4 Seat maps (catalog database)

**`seat_maps`**

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK |
| `venue_id` | uuid | FK → `venues` |
| `name` | text | "Concert, end stage" |
| `version` | smallint | 1, 2, …; UQ (`venue_id`, `name`, `version`) |
| `based_on_id` | uuid | The version it was copied from. No FK: a shard holds only the versions its events use |
| `status` | text | `DRAFT`, `PUBLISHED`, `ARCHIVED` |
| `width`, `height` | integer | Canvas size in map units |
| `background_image_key` | text | Optional floor plan traced in the designer |
| `capacity` | integer | Seats plus standing places; set at publish |
| `published_at` | timestamptz | |

**`seat_map_sections`**

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK |
| `seat_map_id` | uuid | FK → `seat_maps` |
| `name` | text | "Floor", "Block 101", "Stage"; UQ per map among live rows |
| `kind` | text | `SEATED`, `STANDING`, `FEATURE` |
| `capacity` | integer | Required for `STANDING`, empty otherwise (CHECK) |
| `outline` | jsonb | Points of the rectangle or polygon in map units. Only drawn, never queried, so a document is enough |
| `sort_order` | smallint | |

**`seat_map_seats`**

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK |
| `section_id` | uuid | FK → `seat_map_sections` |
| `row_label` | text | A, B, … or 1, 2, … |
| `seat_number` | smallint | |
| `x`, `y` | real | Position in map units |
| `is_accessible` | boolean | Wheelchair space |
| `is_restricted_view` | boolean | |

UQ (`section_id`, `row_label`, `seat_number`) among live rows: a seat exists once.

### 8.5 Genres and performers (catalog database)

**`genres`**: `id` (PK), `name`, `slug` (UQ among live rows).

**`performers`**

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK |
| `name` | text | |
| `slug` | text | UQ among live rows |
| `bio` | text | |
| `image_key` | text | One photo in S3; nullable |

### 8.6 Users (catalog database)

**`users`**: written at sign-up by the catalog database's writer, read from its copy in every region, and published to every read database (§3.7).

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK; the `sub` of the user's session tokens |
| `email` | text | UQ among live rows |
| `name` | text | Shown in the app and on tickets |
| `phone` | text | Nullable; UQ among live rows when set |
| `sms_opt_in` | boolean | |
| `role` | text | `FAN`, `ADMIN` |
| `tokens_valid_after` | timestamptz | Moved by a password change or "sign out everywhere": tokens issued earlier can't be renewed |

**`user_credentials`**: not published to the read databases; read at sign-in from the region's copy of the catalog database.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK |
| `user_id` | uuid | UQ, FK → `users` |
| `password_hash` | text | Argon2id |
| `email_verified_at` | timestamptz | Empty until the sign-up e-mail is confirmed |

### 8.7 Events and tickets (write shard)

An event's own tables, in the shard of its cell (§3.3).

**`events`**

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK |
| `cell` | text | The cell that owns the event's writes (`local-1` locally); carried in URLs and booking calls |
| `slug` | text | UQ among live rows |
| `title` | text | |
| `description` | text | |
| `genre_id` | uuid | FK → `genres` |
| `venue_id` | uuid | FK → `venues` |
| `seat_map_id` | uuid | FK → `seat_maps`: the published version this event sells. Fixed after publish |
| `starts_at` | timestamptz | |
| `ends_at` | timestamptz | Nullable |
| `doors_open_at` | timestamptz | Nullable |
| `status` | text | `DRAFT`, `PUBLISHED`, `PAUSED`, `CANCELLED`, `ENDED`. "On sale" is `PUBLISHED` once `on_sale_at` has passed, so no job has to flip a status |
| `on_sale_at` | timestamptz | When Reserve opens; the waiting room uses it |
| `published_at` | timestamptz | The "latest" sort |
| `max_tickets_per_fan` | smallint | Default 8 |
| `hold_minutes` | smallint | Default 10 |
| `cover_hue` | smallint | Generated cover art when there is no image |

Indexes: (`status`, `published_at` desc) for the list; (`starts_at`); (`venue_id`); (`genre_id`). `PAUSED` is set by the audit on a mismatch: Reserve and Pay refuse while it lasts. "Sold out" is not stored; it comes from the counts (§9.3).

**`event_performers`**

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK |
| `event_id` | uuid | FK → `events` |
| `performer_id` | uuid | FK → `performers` |
| `billing_order` | smallint | 1 is the headliner shown on event cards |
| `role` | text | `HEADLINER`, `SUPPORT` |

UQ (`event_id`, `performer_id`) among live rows.

**`event_tiers`**

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK |
| `event_id` | uuid | FK → `events` |
| `name` | text | VIP, Front Row, General Admission; UQ per event among live rows |
| `description` | text | "Rows A–B, right at the stage" |
| `color` | text | Hex colour on the seat map and legend |
| `price_cents` | integer | CHECK ≥ 0 |
| `currency` | char(3) | `USD` |
| `capacity` | integer | Number of tickets in the tier, set at publish; the audit checks counts against it |
| `sort_order` | smallint | |

**`tickets`**: one row per seat and per standing place, for one event.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK; the id the seat map, Reserve and the live feed use |
| `event_id` | uuid | FK → `events` |
| `tier_id` | uuid | FK → `event_tiers`. Empty only while the event is a draft; publishing requires it |
| `section_id` | uuid | FK → `seat_map_sections` |
| `seat_id` | uuid | FK → `seat_map_seats`; empty for a standing place |
| `status` | text | `AVAILABLE`, `BLOCKED`, `HELD`, `SOLD` |
| `booking_id` | uuid | FK → `bookings`: the **current** owner |

Constraints:
- UQ (`event_id`, `seat_id`) among live rows, where `seat_id` is set: a seat has one ticket per event.
- CHECK: `booking_id` is empty when `AVAILABLE` or `BLOCKED`, and set when `HELD` or `SOLD`.
- **One owner per ticket** is structural: `booking_id` is one column, and every claim and sale is a conditional update on it.

Indexes:
- (`event_id`, `tier_id`, `status`): counts per tier and the status snapshot.
- (`tier_id`, `id`) where `AVAILABLE` and `seat_id` is empty: the GA pool claims are taken from.
- (`booking_id`) where set: free or sell a booking's tickets.

### 8.8 Bookings (write shard)

**`bookings`**: created at checkout, the first Pay; a hold while `HELD`, an order once `CONFIRMED`.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK; the hold's id, made by the app at Reserve: a retried checkout finds this booking |
| `reference` | text | UQ across all rows; `DHM-` + 6 characters (the format the contact form already checks), given at checkout |
| `event_id` | uuid | FK → `events` |
| `user_id` | uuid | The buyer, from the verified session token. No FK: the user's row is in the catalog database (§3.7) |
| `buyer_name`, `buyer_email` | text | From the token at checkout: who bought, and where the tickets are sent |
| `status` | text | `HELD`, `CONFIRMED`, `EXPIRED`, `RELEASED` |
| `ticket_count` | smallint | CHECK 1–8 |
| `amount_cents`, `currency` | integer, char(3) | Sum of `booking_items` |
| `expires_at` | timestamptz | The hold's expiry: Reserve time + `hold_minutes`; moved by extensions |
| `extension_count` | smallint | CHECK 0–2 |
| `active_payment_id` | uuid | FK → `payments`; set while a payment is `INITIATED` or `PROCESSING`. Kept on the booking so "expired with no payment in progress" is a check on one row |
| `closed_at` | timestamptz | When it left `HELD` |
| `tickets_sent_at` | timestamptz | Set by the send-tickets job; makes it safe to repeat |

Constraints and indexes:
- **One active booking per fan per event:** partial UQ (`event_id`, `user_id`) where `HELD`.
- Sweeper: (`expires_at`) where `HELD`.
- My bookings: (`user_id`, `created_at` desc) where `CONFIRMED`.

**`booking_items`**: what a booking claimed, kept for good. `tickets.booking_id` says who owns a ticket *now*; this table says what each booking had and at what price, even after its tickets moved on.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK |
| `booking_id` | uuid | FK → `bookings` |
| `ticket_id` | uuid | FK → `tickets` |
| `tier_id` | uuid | FK → `event_tiers` |
| `price_cents` | integer | The tier's price at Reserve, recorded with the hold |

UQ (`booking_id`, `ticket_id`). Index (`ticket_id`): who booked a ticket over time.

### 8.9 Payments (write shard)

**`payments`**: one row per attempt.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK; also sent to the provider as its idempotency key |
| `booking_id` | uuid | FK → `bookings` |
| `event_id` | uuid | Repeated from the booking: names the cell for webhook forwarding |
| `user_id` | uuid | Repeated from the booking; no FK (§3.7) |
| `attempt_number` | smallint | CHECK 1–3; UQ with `booking_id`. **Caps attempts at 3 in the database** |
| `idempotency_key` | text | UQ across all rows: a double click on Pay returns this payment |
| `status` | text | `INITIATED`, `PROCESSING`, `SUCCEEDED`, `FAILED`, `REQUIRES_REFUND`, `REFUNDED` |
| `provider` | text | `simulator` locally |
| `provider_payment_id` | text | UQ with `provider`, when set |
| `amount_cents`, `currency` | integer, char(3) | Must equal the booking's; webhooks are checked against it |
| `failure_reason` | text | Declined, abandoned, cancelled after extensions, provider error |
| `refund_idempotency_key` | text | UQ when set: a repeated refund never refunds twice |
| `completed_at` | timestamptz | When it reached a final state |

Constraints and indexes:
- **One payment in progress per booking:** partial UQ (`booking_id`) where `INITIATED` or `PROCESSING`.
- **At most one success per booking:** partial UQ (`booking_id`) where `SUCCEEDED`.
- Audit: (`created_at`) where `INITIATED`.
- Reconciliation: (`provider`, `created_at`).

**`payment_provider_events`**: webhook dedupe and evidence.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK |
| `provider` | text | |
| `provider_event_id` | text | UQ with `provider`: **each provider event is applied once** |
| `payment_id` | uuid | FK → `payments` |
| `type` | text | Succeeded, failed, refunded, … |
| `payload_sha256` | text | Hash of the raw body; the body itself stays out of the database |
| `received_at` | timestamptz | |

### 8.10 Records and jobs (write shard)

**`seat_history`**: append-only, one row per change from checkout on. A hold that never reached Pay leaves no row.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK |
| `event_id` | uuid | FK → `events` |
| `booking_id` | uuid | FK → `bookings`; set for a booking's changes (its tickets come from `booking_items`) |
| `ticket_id` | uuid | FK → `tickets`; set when an admin blocks or releases one seat |
| `action` | text | `HELD`, `EXTENDED`, `CONFIRMED`, `EXPIRED`, `RELEASED`, `BLOCKED`, `UNBLOCKED` |
| `reason` | text | Timer, sweeper, taken over by a new checkout, third failed payment, admin note |
| `actor` | text | `payment-service`, `worker:timer`, `worker:sweeper`, or the admin's user id |
| `expires_at` | timestamptz | The booking's expiry after the change |
| `payment_id` | uuid | FK → `payments`, when a payment caused the change |

CHECK: exactly one of `booking_id` and `ticket_id` is set. Indexes: (`event_id`, `created_at`), (`booking_id`). A candidate for monthly partitions once archiving runs.

**`outbox`**: in every shard, and in the catalog database for its copy jobs.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK |
| `job` | text | `SEND_TICKETS`, `REFUND` in a shard; `COPY_TO_SHARDS` in the catalog database |
| `subject_id` | uuid | The booking, payment or edited catalog row the job is about; UQ with `job`, so the same job is never written twice. In the catalog database only among unsent rows: a second edit before the copy runs adds nothing, because the job copies the row as it is when it runs |
| `payload` | jsonb | The job's validated message body: ids only |
| `sent_at` | timestamptz | Empty until handed to the queue |
| `send_attempts` | smallint | |

Index: (`created_at`) where `sent_at` is empty: the relay's scan.

---

## 9. How the schema enforces the rules

### 9.1 Rule → constraint

| Rule | Enforced by |
|---|---|
| A seat exists once in a seat map | UQ (`section_id`, `row_label`, `seat_number`) |
| A seat has one ticket per event | UQ (`event_id`, `seat_id`) |
| A ticket is never sold twice | One `tickets.booking_id` column; claims and sales are conditional updates that must change exactly the expected number of rows |
| One active hold per fan per event | The Redis hold script at Reserve; partial UQ on `bookings` (`event_id`, `user_id`) where `HELD` from checkout on |
| A retry never makes a second booking or charge | `bookings.id` is the hold's id, UQ `payments.idempotency_key`, the payment id as the provider's idempotency key |
| At most 3 payment attempts | CHECK `attempt_number` 1–3 + UQ (`booking_id`, `attempt_number`) |
| One payment in progress, one success per booking | Partial UQs on `payments` |
| A webhook is applied once | UQ (`provider`, `provider_event_id`) |
| At most 8 tickets per fan per event | Checked by the hold script at Reserve and again in the checkout transaction; safe because only one `HELD` booking can exist (§6.3) |
| At most 2 extensions | CHECK `extension_count` 0–2 |
| Ticket state is consistent | CHECK linking `status` and `booking_id` |
| A job is written once | UQ `outbox` (`job`, `subject_id`) |
| A shard's events and tickets name only rows it holds | Foreign keys to the shard's copies of catalog rows (§3.3) |
| One account per e-mail and per phone | UQ on `users` (`email`) and (`phone`), in the one catalog database |
| A booking's buyer is a real user | The user id comes only from a session token signed by the identity service; the nightly audit checks that every booking's user exists (§3.7) |
| A published seat map never changes | Application rule: only drafts are edited; a change makes a new version. Sold tickets point at seats of an unchanging version |

### 9.2 "Free" in one place

In the database, a ticket is free to checkout, the counts and the Redis rebuild when it is `AVAILABLE`, or `HELD` by a booking that is still `HELD`, whose `expires_at` has passed and whose `active_payment_id` is empty. Checkout's claim, the Redis rebuild, the counts and the release jobs all use this one condition, kept in the shared seat module (see [worker-service §2](../services/worker-service.md#how-the-code-is-split)).

### 9.3 Counts

Counts per tier, and "sold out", are counted from `tickets` on the read database with the (`event_id`, `tier_id`, `status`) index and cached at the edge for a second. The event page's free counts come from the event's seat state in the cell's Redis instead, which also counts holds that are in no database yet. Even a stadium is tens of thousands of rows, which an index-only count handles easily. A counter column on `event_tiers` would turn every checkout into an update of the same row, exactly the contention this design avoids. If counts ever become costly, the next step is a per-tier summary refreshed by the worker-service's audit.

---

## 10. Open questions

| # | Question | Leaning |
|---|---|---|
| 1 | **Event URLs:** `/events/<cell>/<slug>`, with booking calls carrying the cell and the event id? | Yes (§4.4) |
| 2 | **Admin panel:** a separate `apps/admin`, or `/admin` routes inside `apps/web`? | Separate app: its own bundle, sign-in and deploy, and fans never download admin code |
| 3 | **Images locally:** an S3-compatible store (MinIO) in Compose, or a folder served by nginx? | MinIO: the same S3 API and upload URLs as production |
| 4 | **Coordinates:** plain columns or PostGIS? | Plain columns until "near me" search is needed |
| 5 | **Price changes:** can a tier's price change after sales start? | No; `booking_items` keep the price paid either way |
| 6 | **Cities:** added by admins when creating venues, or seeded from a gazetteer such as GeoNames? | Added by admins, with the geocoder suggesting the city |
| 7 | **Contact form:** store messages, or only e-mail them? | Out of scope until notification-service exists |
| 8 | **Partitioning** `seat_history`, `payments` and `bookings` by month | Not until archiving is built |
| 9 | **Read database feed:** native PostgreSQL logical replication, or change data capture (Debezium on Amazon MSK)? | Native logical replication: nothing extra to run. CDC only if other consumers (search, analytics) need the same stream |
| 10 | **Seat history of holds that never reach Pay:** keep them anywhere? | No: holds per second and hold-to-Pay conversion are metrics; only bookings need a record |
| 11 | **Personal data residency:** `users` rows (e-mail, name, phone) are written in us-east-1 and copied to every region, and the buyer fields on bookings reach every read database, so personal data leaves its region (GDPR, India's DPDP Act) | Encrypt those columns in the app with a KMS key of the user's home region, and find sign-ins by a keyed hash of the e-mail: every region keeps the rows for joins and counts, and only services allowed to read that region's data see the values |
| 12 | **Copies in shards:** made by catalog-service, or by each shard subscribing to the catalog database through logical replication? | catalog-service: a shard holds only what its events use, and setting up an event never waits for replication |

---

## 11. Build order

1. **Places and venues** (`countries`, `cities`, `venues`), seeded with the venues of today's static events.
2. **Seat maps** (`seat_maps`, `seat_map_sections`, `seat_map_seats`), seeded with today's layout as one published map per venue: VIP rows A–B (10 seats each), Front Row rows C–G (blocks of 5, 12 and 5 seats), and a standing floor of 300.
3. **Catalog** (`genres`, `performers`, `events`, `event_performers`, `event_tiers`, generated `tickets`), seeded with today's events. Replaces `apps/web/src/data/` behind the same function shapes.
4. **Users** (`users`, `user_credentials`): sign-up and sign-in on the api-gateway with signed session tokens; a few seeded fans and one admin.
5. **Reserve and checkout:** the Redis hold script, then the checkout transaction (`bookings`, `booking_items`, `seat_history`): the first race-safe write, tested with two fans for one seat, 500 fans for 100 GA tickets, and a hold lost from Redis before checkout.
6. **Payments** (`payments`, `payment_provider_events`, `outbox`) against the PSP simulator.
7. **Admin panel:** the seat-map designer, then event setup, with `venue_images` and `event_images`.
8. Drop the placeholder `greetings` table.
