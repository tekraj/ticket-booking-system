import { withReplicas, type PgWithReplicas } from "drizzle-orm/pg-core";
import { primary, replica, type Database } from "./client.js";

export const db: PgWithReplicas<Database> = withReplicas(primary, [replica]);

export type { Database };
export { env as dbEnv } from "./env.js";
export * from "./schema.js";
