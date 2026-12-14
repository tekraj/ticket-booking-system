// The catalog database: places, venues, seat maps, genres, performers and users.
import { defineConfig } from "drizzle-kit";
import { env } from "./src/env.js";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema/catalog.ts",
  out: "./drizzle/catalog",
  dbCredentials: {
    url: env.CATALOG_DATABASE_WRITE_URL,
  },
});
