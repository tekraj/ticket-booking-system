import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import type { z } from "zod";
import { eventImages } from "./table";

export const insertEventImageSchema = createInsertSchema(eventImages);
export const selectEventImageSchema = createSelectSchema(eventImages);
export const updateEventImageSchema = selectEventImageSchema
  .omit({ id: true, createdAt: true, updatedAt: true, deletedAt: true })
  .partial();

export type EventImage = z.infer<typeof selectEventImageSchema>;
export type NewEventImage = z.infer<typeof insertEventImageSchema>;
export type UpdateEventImage = z.infer<typeof updateEventImageSchema>;
