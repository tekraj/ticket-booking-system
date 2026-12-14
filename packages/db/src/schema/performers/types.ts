import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import type { z } from "zod";
import { performers } from "./table";

export const insertPerformerSchema = createInsertSchema(performers);
export const selectPerformerSchema = createSelectSchema(performers);
export const updatePerformerSchema = selectPerformerSchema
  .omit({ id: true, createdAt: true, updatedAt: true, deletedAt: true })
  .partial();

export type Performer = z.infer<typeof selectPerformerSchema>;
export type NewPerformer = z.infer<typeof insertPerformerSchema>;
export type UpdatePerformer = z.infer<typeof updatePerformerSchema>;
