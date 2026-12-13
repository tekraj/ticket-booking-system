import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { primary } from "./client.js";

await migrate(primary, { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });
await primary.$client.end();
console.log("migrations applied");
