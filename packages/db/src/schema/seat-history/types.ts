import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import type { z } from "zod";
import { seatHistory } from "./table";

export const insertSeatHistorySchema = createInsertSchema(seatHistory);
export const selectSeatHistorySchema = createSelectSchema(seatHistory);
export const updateSeatHistorySchema = selectSeatHistorySchema
  .omit({ id: true, createdAt: true, updatedAt: true, deletedAt: true })
  .partial();

export type SeatHistory = z.infer<typeof selectSeatHistorySchema>;
export type NewSeatHistory = z.infer<typeof insertSeatHistorySchema>;
export type UpdateSeatHistory = z.infer<typeof updateSeatHistorySchema>;
