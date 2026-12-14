import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { catalogPrimary, primary } from "./client.js";
import { env } from "./env.js";

const folder = (name: string) => fileURLToPath(new URL(`../drizzle/${name}`, import.meta.url));

async function ensureDatabase(connectionString: string): Promise<void> {
  const url = new URL(connectionString);
  const name = decodeURIComponent(url.pathname.slice(1));
  url.pathname = "/postgres";
  const admin = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  try {
    const { rowCount } = await admin.query("select 1 from pg_database where datname = $1", [name]);
    if (!rowCount) {
      await admin.query(`create database "${name.replaceAll('"', '""')}"`);
      console.log(`created database ${name}`);
    }
  } finally {
    await admin.end();
  }
}

await ensureDatabase(env.CATALOG_DATABASE_WRITE_URL);
await ensureDatabase(env.DATABASE_WRITE_URL);

await migrate(catalogPrimary, { migrationsFolder: folder("catalog") });
console.log("catalog migrations applied");
await migrate(primary, { migrationsFolder: folder("shard") });
console.log("shard migrations applied");

await Promise.all([catalogPrimary.$client.end(), primary.$client.end()]);
