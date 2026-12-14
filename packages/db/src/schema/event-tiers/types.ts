import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import type { z } from "zod";
import { eventTiers } from "./table";

export const insertEventTierSchema = createInsertSchema(eventTiers);
export const selectEventTierSchema = createSelectSchema(eventTiers);
export const updateEventTierSchema = selectEventTierSchema
  .omit({ id: true, createdAt: true, updatedAt: true, deletedAt: true })
  .partial();

export type EventTier = z.infer<typeof selectEventTierSchema>;
export type NewEventTier = z.infer<typeof insertEventTierSchema>;
export type UpdateEventTier = z.infer<typeof updateEventTierSchema>;
