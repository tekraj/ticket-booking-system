import { withReplicas, type PgWithReplicas } from "drizzle-orm/pg-core";
import {
  catalogPrimary,
  catalogReplica,
  primary,
  replica,
  type CatalogDatabase,
  type ShardDatabase,
} from "./client";

export const db: PgWithReplicas<ShardDatabase> = withReplicas(primary, [replica]);

export const catalogDB: PgWithReplicas<CatalogDatabase> = withReplicas(catalogPrimary, [
  catalogReplica,
]);

export { createCatalogEvent } from "./event-write.js";
export type { CreateEventInput, CreatedEvent } from "./event-write.types.js";
export { catalogPrimary, primary };
export type { CatalogDatabase, ShardDatabase };
export * from "./constants/index";
export * from "./schema/index";
