# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Dhoomdhaam is a global event ticket booking platform whose core guarantee is that no ticket is ever sold twice. The repository holds two things at different stages:

- **The architecture** (README.md and `docs/`) describes the full production design on AWS: one **cell** per region (`us`, `eu`, `ap`), each a self-contained booking back end scaled horizontally on EKS, whose Aurora database is the write shard for its events, with a failover copy in the nearest other region that is promoted automatically if its own region is lost. Every region has one hybrid read database (1 provisioned + 1 Serverless v2 reader) holding every shard, the Catalog database and public user profiles, fed by Debezium CDC through Amazon MSK. The Catalog and Identity databases are separate, with writers in `us-east-1`. Each cell's Redis is a 2-region ElastiCache Global Datastore (active + failover region) holding seat holds, which reach the database only when the fan pays, and per-event seat streams; a relay carries the seat streams through MSK to a seat-cache Redis in every region, which serves snapshots, payment-status polls and Centrifugo for the live seat map. payment-service confirms a sale only once a 100 ms LSN poller sees it in the failover copy. Background jobs run on Lambda + SQS + EventBridge Scheduler.
- **The code** is a local slice that shows the design works: the React fan app, the React admin app, the api-gateway (holds, a checkout with simulated payment approval/decline, and admin event creation), the database package, Redis + Centrifugo for realtime, and a BullMQ-backed worker-service that expires Redis holds. payment-service, identity-service and notification-service exist only in the docs so far, and AWS-only pieces (MSK, Global Datastore, Lambda/SQS, ARC) are stood in for locally.

When the code and the architecture differ on something that can't run locally, the docs describe the architecture as the README proposes it, not the local stand-in.

## Commands

pnpm workspace with Turborepo; Node ≥ 24, pnpm 10.28.2 (`packageManager` in package.json).

```bash
pnpm install
cp .env.example .env     # shared local defaults; an app/package .env overrides them
pnpm dev                 # all apps in watch mode (turbo)
pnpm build               # build everything (turbo; dependencies first)
pnpm check-types         # tsc --noEmit in every package
pnpm lint                # eslint: Node, React and restricted-type configs from tooling/eslint-config
pnpm format              # prettier --write . (format:check to verify)
pnpm db:migrate          # apply Drizzle migrations: the catalog database, then the shard
pnpm db:seed             # insert the demo events; runs once per database (recorded in drizzle.__dhoomdhaam_seeds)
pnpm --filter @dhoomdhaam/db generate   # generate migrations for both databases after editing packages/db/src/schema/
pnpm --filter <package> <script>  # run one package's script (@dhoomdhaam/web, @dhoomdhaam/api-gateway, @dhoomdhaam/db, ...)
```

There is no test runner yet; `check-types`, `lint` and `format:check` are the checks.

**Local stack:**

```bash
docker compose up --build    # everything: app at http://localhost (nginx :80), admin at http://localhost/admin/, api-gateway :4000, Centrifugo :8000
# or run only the infrastructure in Docker and the apps with hot reload:
docker compose -f docker-compose-dev.yml up -d --wait   # Postgres primary + replica, Redis, Centrifugo
pnpm db:migrate && pnpm db:seed && pnpm dev              # web on WEB_PORT (3000 in .env.example), admin on ADMIN_PORT (5000), api-gateway on 4000
```

Don't run both Compose stacks at once: they publish the same host ports (Redis on 6379, Postgres on 5432/5433).

In the full stack, `nginx` is the only entry point for the browser. The `web` and `admin` services only build: their images copy the Vite builds into the `web-dist` and `admin-dist` volumes and exit, and nginx serves them (the admin under `/admin/`). nginx also reverse-proxies `/trpc/` to the api-gateway and `/notification/*` to Centrifugo (WebSocket upgrade included). The api-gateway has no WebSocket code: it only signs connection tokens and publishes. Hold expiry jobs are scheduled through `@dhoomdhaam/event-manager` (BullMQ locally, standing in for the SQS hold timers); `worker-service` consumes them, frees expired holds in Redis, and publishes seat availability to the Centrifugo stream.

Postgres primary is on :5432 and its streaming replica on :5433 (the replica is cloned with `pg_basebackup` on first start). Both run `postgres:18.6`, the engine of production's Aurora PostgreSQL 18.6.2; keep the image's minor version at or below Aurora's. In the full stack their data is bind-mounted under `./data/` and lives in `18/docker` inside each folder (the image's PostgreSQL 18 layout); delete those folders to reset. The dev stack uses named volumes instead. Centrifugo's admin UI is only at http://localhost:8000 (password in docker-compose.yml); nginx does not proxy Centrifugo's admin, API or metrics. The `migrate` compose service applies migrations, then the seeds, before the api-gateway starts. Compose doesn't recreate a container when only a mounted config file changes, so run `docker compose restart centrifugo` (or `nginx`) after editing their config.

Admin sign-in uses `ADMIN_USERNAME` / `ADMIN_PASSWORD` from the root `.env` (default `admin` / `dhoomdhaam-local-admin-password`; at least 12 characters). Fans sign in by name only (a prototype with no verification): the api-gateway creates a `users` row without credentials and returns an HS256 JWT signed with `WEB_USER_JWT_SECRET_KEY` (at least 32 characters), which the web app keeps in `localStorage`.

## Code architecture

- **`apps/api-gateway`**: Node `http` server with the tRPC standalone adapter at `/trpc/` and `/health`. Routers in `src/routers/` (`catalog`, `booking`, `realtime`, `webUser`, `admin`), procedures in `src/api/<area>/`, hold and booking logic in `src/services/` (`holds.ts`: Redis holds, rate limit, one-action lock, expiry scheduling, seat publishes; `booking.ts`: pricing, quota and the conditional ticket updates used by checkout). `webUserProcedure` and `adminProcedure` in `src/trpc.ts` guard fan and admin routes. Its `package.json` exports only `./router` types, which is how the React apps get end-to-end types (`import type { AppRouter } from "@dhoomdhaam/api-gateway/router"`). Because of this, they type-check against the api-gateway's built `.d.ts`; turbo builds dependencies first. Internal imports use the `@api-gateway/*` alias.
- **`apps/web`**: React 19 + Vite + Tailwind 4, tRPC through TanStack Query (`src/trpc.ts`). `/trpc` is proxied to the api-gateway in development and through nginx in the containerized build. Local Vite development connects directly to Centrifugo at `ws://localhost:8000/connection/websocket`; the containerized build uses nginx's `/notification` proxy.
  - Routing is TanStack Router with code-based routes in `src/router.tsx` (no file-based codegen). Route loaders call tRPC; pages read typed params, search params and loader data through `getRouteApi("<path>")`, not by importing route objects, which would create import cycles. The home page keeps `q` and `page` in the URL via `validateSearch`. Pages other than the home page are lazy-loaded with `lazyRouteComponent`.
  - Client state lives in Zustand stores under `src/stores/` (e.g. the per-event seat selection and hold). The booking flow (reserve, update the hold, checkout, release) is in `src/hooks/useEventBooking.ts`. Tier ids and display styles are in `src/lib/tiers.ts`; prices come from each event's saved tiers, and the 8-ticket limit from `@dhoomdhaam/types`.
  - Forms use react-hook-form with `zodResolver`: a Zod schema in `src/schemas/` is the single source of validation rules and of the form's type (`z.infer`).
- **`apps/admin`**: React admin panel (event list and event creation) on the api-gateway's `admin` router, built with `--base=/admin/`.
- **`apps/worker-service`**: consumes scheduled hold-expiry events, frees a hold in Redis only if it is still held with the same expiry, and publishes "available" to the seat channel.
- **`packages/db`** (`@dhoomdhaam/db`): Drizzle ORM, two databases with one client each, both `withReplicas` (selects and `.query` go to the replica, writes to the writer):
  - `db`: the ticket database, a write shard (`DATABASE_*_URL`): events, tiers, tickets, bookings, payments, seat history, outbox, plus same-id copies of the catalog rows its events use. `primary` is its writer.
  - `catalogDB`: the catalog database (`CATALOG_DATABASE_*_URL`): places, venues, seat maps, genres, performers, and locally also users and credentials (the Identity database in production). `catalogPrimary` is its writer.
  - Use the writer directly when a read must see a write that just happened.
  - Tables are defined once in `src/schema/<table>/` (`columns.ts`, `table.ts`, `relation.ts`, `types.ts`); the copied tables (countries, cities, venues, seat maps, genres, performers) are the same objects in both. `src/schema/catalog.ts` and `src/schema/shard.ts` pick each database's tables and relations, and each has its own drizzle-kit config and migrations folder (`drizzle/catalog`, `drizzle/shard`). There are no foreign keys between the databases: `user_id` in the shard is a plain id from the session token.
  - `src/event-write.ts` (`createCatalogEvent`) writes an admin-created event: catalog rows in the catalog database, then the same-id copies, the event, its tiers and generated tickets in the shard.
  - Locally both databases are on one Postgres server (`dhoomdhaam` and `dhoomdhaam_catalog`); `migrate` creates a missing one, then applies the catalog migrations and the shard's.
- **`packages/cache-manager`**: the Redis client, hold key builders (every key carries the `{event_id}` hash tag) and the atomic Lua scripts for reserving, updating and finalizing (sold or freed) holds.
- **`packages/event-manager`**: provider-neutral event publishing: scheduled events (BullMQ), Redis Pub/Sub, and `publishRedisStreamEvent` for Centrifugo publications.
- **`packages/types`**: shared enums, constants (statuses, limits, regions) and Zod input schemas used by the api-gateway and the React apps.
- **`tooling/`**: shared TypeScript, Prettier, ESLint and Tailwind configs.

**Realtime path** (spread over several files):

1. The api-gateway (`src/realtime.ts`) and the worker-service publish through `publishRedisStreamEvent`, which `XADD`s an entry with fields `method=publish` and `payload=<JSON {channel, data}>` to the Redis Stream `centrifugo:publications`.
2. Centrifugo's `redis_stream` consumer (`compose/centrifugo/config.json`) reads the stream and publishes to the channel.
3. The browser (`apps/web/src/realtime.ts`) uses a connection token from `realtime.connectionToken` and subscribes to the channel. Local Vite development uses Centrifugo's WebSocket directly at port 8000; the containerized build connects through nginx's `/notification` path with WebSocket, HTTP-streaming, and SSE transports.

In production this local path stands in for the seat-stream relay → MSK → regional seat-feed consumer → Centrifugo path described in `docs/services/websocket-service.md`.

Constraints that span files:

- Connection tokens are HS256 JWTs signed by the api-gateway. Its `CENTRIFUGO_TOKEN_HMAC_SECRET_KEY` must equal Centrifugo's `CENTRIFUGO_CLIENT_TOKEN_HMAC_SECRET_KEY`; docker-compose.yml shares one YAML anchor for both.
- Channel namespaces (`seats:`, `personal:`) are declared in `compose/centrifugo/config.json`; Centrifugo rejects channels in an undeclared namespace.
- A new web origin must be added to `client.allowed_origins` in the same file (today `http://localhost` and `http://localhost:3000`); other origins get a 403 on the WebSocket handshake.
- The stream name must match in four places: the api-gateway and worker-service env (`CENTRIFUGO_STREAM`), the consumer's `streams`, and docker-compose.yml.

## Conventions

- TypeScript is strict with `noUncheckedIndexedAccess` and `verbatimModuleSyntax`. Node packages are ESM with `NodeNext` resolution, so relative imports need the `.js` extension; apps use path aliases (`@api-gateway/*`, `@worker-service/*`, `@web/*`, `@admini/*`) for internal imports.
- Dependencies are pinned to exact versions (`pnpm add --save-exact`).
- Each Node package validates its environment with `@t3-oss/env-core` in `src/env.ts`. Local Node scripts load the root `.env` first, then an optional package/app `.env` so local values override shared defaults; both are gitignored. Keep `.env.example` files updated when adding variables, along with the service in `docker-compose.yml`.
- Dockerfiles use `turbo prune <package> --docker` and build from the repository root.
- Double-booking guards are commented in the code by their layer number from README §5.2 (e.g. "Layer 6: atomic seat hold"); keep those comments in step with that table.

## Architecture documents

- `README.md` is the architecture blueprint (v1.6): it describes the system as it will be built, never as "proposed" or "not implemented". It maps each requirement to its solution and carries short per-service summaries; §11 is local development.
- Full flows for each service live in `docs/services/<service>.md`. Requirements and business rules live in `docs/requirements/REQUIREMENTS.md`; the cost model lives in `docs/cost/COST.md`; the data flow and schema design live in `docs/database/DATABASE-DESIGN.md`, the one document with column-level detail; the Redis design (what each cell's Redis and each region's seat cache hold, seat streams, expiry, failover) lives in `docs/redis/REDIS-DESIGN.md`.
- The docs follow the README's proposed design, not the local stand-ins for AWS services.
- When a flow changes, update the service doc and its README summary together, and COST.md if the topology changes.
- Keep these documents top-level: no JSON payloads, column-level schemas (outside DATABASE-DESIGN.md), config minutiae or code.
