import { primary } from "../src/index.js";

/**
 * Applied seeds are recorded in the shard database next to Drizzle's own migration
 * ledger (`drizzle.__drizzle_migrations`), outside the app's schema, so drizzle-kit
 * never sees the table and no migration has to create it.
 */
const LEDGER = "drizzle.__dhoomdhaam_seeds";

/**
 * Runs `seed` only if no seed called `name` has been recorded yet, then records it.
 * Once recorded, the seed never runs again, even if its rows are later deleted.
 * An advisory lock makes concurrent runs (two `migrate` containers, or a manual
 * `pnpm db:seed` during `docker compose up`) wait for each other instead of seeding twice.
 * If `seed` throws, nothing is recorded and the next run tries again, so a seed must
 * itself skip rows that an earlier, failed attempt already inserted.
 */
export async function runSeedOnce(name: string, seed: () => Promise<void>): Promise<void> {
  const client = await primary.$client.connect();
  try {
    await client.query("select pg_advisory_lock(hashtext('dhoomdhaam:seed'))");
    try {
      await client.query("create schema if not exists drizzle");
      await client.query(
        `create table if not exists ${LEDGER} (
          name text primary key,
          applied_at timestamptz not null default now()
        )`,
      );

      const { rowCount } = await client.query(`select 1 from ${LEDGER} where name = $1`, [name]);
      if (rowCount) {
        console.info(`Seed ${name} was already applied; skipping`);
        return;
      }

      await seed();
      await client.query(`insert into ${LEDGER} (name) values ($1)`, [name]);
      console.info(`Seed ${name} applied`);
    } finally {
      await client.query("select pg_advisory_unlock(hashtext('dhoomdhaam:seed'))");
    }
  } finally {
    client.release();
  }
}
