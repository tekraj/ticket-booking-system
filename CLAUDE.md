# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Dhoomdhaam is a global event ticket booking platform whose core guarantee is that no ticket is ever sold twice. The repository holds two things at different stages:

- **The architecture** (README.md and `docs/`) describes the full production design on AWS: cells (self-contained copies of the booking back end; each cell's Aurora database is the write shard for its events, with a failover copy in the nearest other region that is promoted if its own is lost), one read database per region merged from every shard by PostgreSQL logical replication, a Redis per cell as an ElastiCache Global Datastore (seat holds, which reach the database only when the fan pays, and per-event seat streams copied to every region for the live seat map), payment-service, background jobs on Lambda + SQS + EventBridge Scheduler, and Centrifugo for live seat maps.
- **The code** is an early local slice of it: the React app, api-gateway, database package, Redis + Centrifugo for realtime, and a BullMQ-backed worker-service for expiring Redis holds. payment-service, catalog-service and notification-service exist only in the docs so far.

## Commands

pnpm workspace with Turborepo; Node ≥ 24, pnpm 10.28.2 (`packageManager` in package.json).

```bash
pnpm install
pnpm dev                 # all apps in watch mode (turbo)
pnpm build               # build everything (turbo; dependencies first)
pnpm check-types         # tsc --noEmit in every package
pnpm format              # prettier --write . (format:check to verify)
pnpm db:migrate          # apply Drizzle migrations: the catalog database, then the shard
pnpm db:seed             # insert the demo events; runs once per database (recorded in drizzle.__dhoomdhaam_seeds)
pnpm --filter @dhoomdhaam/db generate   # generate migrations for both databases after editing packages/db/src/schema/
pnpm --filter <package> <script>  # run one package's script (@dhoomdhaam/web, @dhoomdhaam/api-gateway, @dhoomdhaam/db)
```

There is no test runner or linter yet; `check-types` and `format:check` are the only checks.

**Local stack:**

```bash
docker compose up --build    # everything: app at http://localhost (nginx :80), api-gateway :4000, Centrifugo :8000
# or run only the infrastructure in Docker and the apps with hot reload:
docker compose up -d postgres-primary postgres-replica redis centrifugo
pnpm db:migrate && pnpm dev  # web on :5173 (Vite), api-gateway on :4000
```

In compose, `nginx` is the only entry point for the browser. The `web` service only builds: its image copies the Vite build into the `web-dist` volume and exits, and nginx serves that volume. nginx also reverse-proxies `/trpc/` to the api-gateway and `/notification/*` to Centrifugo (WebSocket upgrade included). The api-gateway has no WebSocket code: it only signs connection tokens and publishes. Hold expiry events are scheduled through the generic event-manager API; `worker-service` consumes them, releases expired holds in Redis, and publishes seat availability to the Centrifugo stream.

Postgres primary is on :5432 and its streaming replica on :5433 (the replica is cloned with `pg_basebackup` on first start). Both run `postgres:18.6`, the engine of production's Aurora PostgreSQL 18.6.2; keep the image's minor version at or below Aurora's. Their data is bind-mounted under `./data/` and lives in `18/docker` inside each folder (the image's PostgreSQL 18 layout); delete those folders to reset. Centrifugo's admin UI is only at http://localhost:8000 (password in docker-compose.yml); nginx does not proxy Centrifugo's admin, API or metrics. The `migrate` compose service applies migrations, then the seeds, before the api-gateway starts. Compose doesn't recreate a container when only a mounted config file changes, so run `docker compose restart centrifugo` (or `nginx`) after editing their config.

## Code architecture

- **`apps/api-gateway`**: Node `http` server with the tRPC standalone adapter at `/trpc/` and `/health`. Its `package.json` exports only `./router` types, which is how `apps/web` gets end-to-end types (`import type { AppRouter } from "@dhoomdhaam/api-gateway/router"`). Because of this, the web app type-checks against the api-gateway's built `.d.ts`; turbo builds dependencies first.
- **`apps/web`**: React 19 + Vite + Tailwind 4, tRPC through TanStack Query (`src/trpc.ts`). `/trpc` is proxied to the api-gateway in development and through nginx in the containerized build. Local Vite development connects directly to Centrifugo at `ws://localhost:8000/connection/websocket`; the containerized build uses nginx's `/notification` proxy.
  - Routing is TanStack Router with code-based routes in `src/router.tsx` (no file-based codegen). Pages read typed params, search params and loader data through `getRouteApi("<path>")`, not by importing route objects, which would create import cycles. The home page keeps `q` and `page` in the URL via `validateSearch`. Pages other than the home page are lazy-loaded with `lazyRouteComponent`.
  - Client state lives in Zustand stores under `src/stores/` (e.g. the per-event seat selection). Server data will come through tRPC and TanStack Query.
  - Pages still use static data in `src/data/` (events, seat plans); route loaders and pages call it through functions shaped like the future API, so those calls get swapped for tRPC. Tiers and prices (VIP $100, Front Row $50, GA $10) and the 8-ticket limit are in `src/lib/tiers.ts`.
  - Forms use react-hook-form with `zodResolver`: a Zod schema in `src/schemas/` is the single source of validation rules and of the form's type (`z.infer`).
- **`packages/db`** (`@dhoomdhaam/db`): Drizzle ORM, two databases with one client each, both `withReplicas` (selects and `.query` go to the replica, writes to the writer):
  - `db`: the ticket database, a write shard (`DATABASE_*_URL`): events, tiers, tickets, bookings, payments, seat history, outbox, plus same-id copies of the catalog rows its events use. `primary` is its writer.
  - `catalogDB`: the catalog database (`CATALOG_DATABASE_*_URL`): places, venues, seat maps, genres, performers, users and credentials. `catalogPrimary` is its writer.
  - Use the writer directly when a read must see a write that just happened.
  - Tables are defined once in `src/schema/*.ts`; the copied tables (countries, cities, venues, seat maps, genres, performers) are the same objects in both. `src/schema/catalog.ts` and `src/schema/shard.ts` pick each database's tables and relations, and each has its own drizzle-kit config and migrations folder (`drizzle/catalog`, `drizzle/shard`). There are no foreign keys between the databases: `user_id` in the shard is a plain id from the session token.
  - Locally both databases are on one Postgres server (`dhoomdhaam` and `dhoomdhaam_catalog`); `migrate` creates a missing one, then applies the catalog migrations and the shard's.
- **`packages/typescript-config`, `packages/prettier-config`**: shared configs.

**Realtime path** (spread over several files):

1. The api-gateway (`src/realtime.ts`) publishes by `XADD`ing an entry with fields `method=publish` and `payload=<JSON {channel, data}>` to the Redis Stream `centrifugo:publications`.
2. Centrifugo's `redis_stream` consumer (`compose/centrifugo/config.json`) reads the stream and publishes to the channel.
3. The browser (`apps/web/src/realtime.ts`) uses a connection token from `realtime.connectionToken` and subscribes to the channel. Local Vite development uses Centrifugo's WebSocket directly at port 8000; the containerized build connects through nginx's `/notification` path with WebSocket, HTTP-streaming, and SSE transports.

Constraints that span files:

- Connection tokens are HS256 JWTs signed by the api-gateway. Its `CENTRIFUGO_TOKEN_HMAC_SECRET_KEY` must equal Centrifugo's `CENTRIFUGO_CLIENT_TOKEN_HMAC_SECRET_KEY`; docker-compose.yml shares one YAML anchor for both.
- Channel namespaces (`seats:`, `personal:`) are declared in `compose/centrifugo/config.json`; Centrifugo rejects channels in an undeclared namespace.
- A new web origin must be added to `client.allowed_origins` in the same file (today `http://localhost` and `http://localhost:3000`); other origins get a 403 on the WebSocket handshake.
- The stream name must match in three places: the api-gateway env (`CENTRIFUGO_STREAM`), the consumer's `streams`, and docker-compose.yml.

## Conventions

- TypeScript is strict with `noUncheckedIndexedAccess` and `verbatimModuleSyntax`. Node packages are ESM with `NodeNext` resolution, so relative imports need the `.js` extension.
- Dependencies are pinned to exact versions (`pnpm add --save-exact`).
- Each Node package validates its environment with `@t3-oss/env-core` in `src/env.ts`. Local Node scripts load the root `.env` first, then an optional package/app `.env` so local values override shared defaults; both are gitignored. Keep `.env.example` files updated when adding variables, along with the service in `docker-compose.yml`.
- Dockerfiles use `turbo prune <package> --docker` and build from the repository root.

## Architecture documents

- `README.md` is the architecture blueprint: it describes the system as it will be built, never as "proposed" or "not implemented". It maps each requirement to its solution, carries short per-service summaries, and keeps rationale only in §11 (trade-offs).
- Full flows for each service live in `docs/services/<service>.md`. Requirements and business rules live in `docs/requirements/REQUIREMENTS.md`; the cost model lives in `docs/cost/COST.md`; the data flow and schema design live in `docs/database/DATABASE-DESIGN.md`, the one document with column-level detail; the Redis design (what each cell's Redis holds, seat streams, expiry, failover) lives in `docs/redis/REDIS-DESIGN.md`.
- When a flow changes, update the service doc and its README summary together, and COST.md if the topology changes.
- Keep these documents top-level: no JSON payloads, column-level schemas, config minutiae or code.
