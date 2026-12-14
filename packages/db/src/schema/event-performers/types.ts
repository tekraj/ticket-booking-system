import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import type { z } from "zod";
import { eventPerformers } from "./table";

export const insertEventPerformerSchema = createInsertSchema(eventPerformers);
export const selectEventPerformerSchema = createSelectSchema(eventPerformers);
export const updateEventPerformerSchema = selectEventPerformerSchema
  .omit({ id: true, createdAt: true, updatedAt: true, deletedAt: true })
  .partial();

export type EventPerformer = z.infer<typeof selectEventPerformerSchema>;
export type NewEventPerformer = z.infer<typeof insertEventPerformerSchema>;
export type UpdateEventPerformer = z.infer<typeof updateEventPerformerSchema>;
