import { withReplicas, type PgWithReplicas } from "drizzle-orm/pg-core";
import {
  catalogPrimary,
  catalogReplica,
  primary,
  replica,
  type CatalogDatabase,
  type ShardDatabase,
} from "./client.js";

export const db: PgWithReplicas<ShardDatabase> = withReplicas(primary, [replica]);

export const catalogDB: PgWithReplicas<CatalogDatabase> = withReplicas(catalogPrimary, [
  catalogReplica,
]);

export { catalogPrimary, primary };
export type { CatalogDatabase, ShardDatabase };
export { env as dbEnv } from "./env.js";
export * from "./constants/index.js";
export * from "./schema/index.js";
