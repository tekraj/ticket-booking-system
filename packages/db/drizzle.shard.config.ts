// A write shard: events, tickets, bookings, payments, and copies of the catalog rows its events use.
import { defineConfig } from "drizzle-kit";
import { env } from "./src/env.js";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema/shard.ts",
  out: "./drizzle/shard",
  dbCredentials: {
    url: env.DATABASE_WRITE_URL,
  },
});
