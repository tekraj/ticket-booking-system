import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { env } from "./env.js";
import * as catalogSchema from "./schema/catalog.js";
import * as shardSchema from "./schema/shard.js";

export type ShardDatabase = NodePgDatabase<typeof shardSchema> & { $client: Pool };
export type CatalogDatabase = NodePgDatabase<typeof catalogSchema> & { $client: Pool };

export function connectShard(connectionString: string): ShardDatabase {
  return drizzle({ connection: { connectionString }, schema: shardSchema });
}

export function connectCatalog(connectionString: string): CatalogDatabase {
  return drizzle({ connection: { connectionString }, schema: catalogSchema });
}

export const primary: ShardDatabase = connectShard(env.DATABASE_WRITE_URL);
export const replica: ShardDatabase = connectShard(env.DATABASE_READ_URL);

export const catalogPrimary: CatalogDatabase = connectCatalog(env.CATALOG_DATABASE_WRITE_URL);
export const catalogReplica: CatalogDatabase = connectCatalog(env.CATALOG_DATABASE_READ_URL);
