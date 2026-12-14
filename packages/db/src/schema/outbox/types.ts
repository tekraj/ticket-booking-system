import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import type { z } from "zod";
import { outbox } from "./table";

export const insertOutboxSchema = createInsertSchema(outbox);
export const selectOutboxSchema = createSelectSchema(outbox);
export const updateOutboxSchema = selectOutboxSchema
  .omit({ id: true, createdAt: true, updatedAt: true, deletedAt: true })
  .partial();

export type Outbox = z.infer<typeof selectOutboxSchema>;
export type NewOutbox = z.infer<typeof insertOutboxSchema>;
export type UpdateOutbox = z.infer<typeof updateOutboxSchema>;
