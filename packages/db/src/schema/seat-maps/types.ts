import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import type { z } from "zod";
import { seatMaps } from "./table";

export const insertSeatMapSchema = createInsertSchema(seatMaps);
export const selectSeatMapSchema = createSelectSchema(seatMaps);
export const updateSeatMapSchema = selectSeatMapSchema
  .omit({ id: true, createdAt: true, updatedAt: true, deletedAt: true })
  .partial();

export type SeatMap = z.infer<typeof selectSeatMapSchema>;
export type NewSeatMap = z.infer<typeof insertSeatMapSchema>;
export type UpdateSeatMap = z.infer<typeof updateSeatMapSchema>;
