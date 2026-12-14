import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import type { z } from "zod";
import { seatMapSeats } from "./table";

export const insertSeatMapSeatSchema = createInsertSchema(seatMapSeats);
export const selectSeatMapSeatSchema = createSelectSchema(seatMapSeats);
export const updateSeatMapSeatSchema = selectSeatMapSeatSchema
  .omit({ id: true, createdAt: true, updatedAt: true, deletedAt: true })
  .partial();

export type SeatMapSeat = z.infer<typeof selectSeatMapSeatSchema>;
export type NewSeatMapSeat = z.infer<typeof insertSeatMapSeatSchema>;
export type UpdateSeatMapSeat = z.infer<typeof updateSeatMapSeatSchema>;
