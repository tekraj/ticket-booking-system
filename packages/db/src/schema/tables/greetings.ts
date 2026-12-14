import { bigint, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const greetings = pgTable("greetings", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  message: text("message").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
