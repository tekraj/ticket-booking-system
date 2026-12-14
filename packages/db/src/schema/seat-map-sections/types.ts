import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import type { z } from "zod";
import { seatMapSections } from "./table";

export const insertSeatMapSectionSchema = createInsertSchema(seatMapSections);
export const selectSeatMapSectionSchema = createSelectSchema(seatMapSections);
export const updateSeatMapSectionSchema = selectSeatMapSectionSchema
  .omit({ id: true, createdAt: true, updatedAt: true, deletedAt: true })
  .partial();

export type SeatMapSection = z.infer<typeof selectSeatMapSectionSchema>;
export type NewSeatMapSection = z.infer<typeof insertSeatMapSectionSchema>;
export type UpdateSeatMapSection = z.infer<typeof updateSeatMapSectionSchema>;
