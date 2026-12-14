import { bigint, text, timestamp } from "drizzle-orm/pg-core";

export const greetingsColumns = {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  message: text("message").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
};
