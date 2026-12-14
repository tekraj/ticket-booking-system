import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import type { z } from "zod";
import { bookingItems } from "./table";

export const insertBookingItemSchema = createInsertSchema(bookingItems);
export const selectBookingItemSchema = createSelectSchema(bookingItems);
export const updateBookingItemSchema = selectBookingItemSchema
  .omit({ id: true, createdAt: true, updatedAt: true, deletedAt: true })
  .partial();

export type BookingItem = z.infer<typeof selectBookingItemSchema>;
export type NewBookingItem = z.infer<typeof insertBookingItemSchema>;
export type UpdateBookingItem = z.infer<typeof updateBookingItemSchema>;
