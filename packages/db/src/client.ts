import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { env } from "./env.js";
import * as schema from "./schema.js";

export type Database = NodePgDatabase<typeof schema> & { $client: Pool };

export function connect(connectionString: string): Database {
  return drizzle({ connection: { connectionString }, schema });
}

export const primary: Database = connect(env.DATABASE_WRITE_URL);

export const replica: Database = connect(env.DATABASE_READ_URL);
