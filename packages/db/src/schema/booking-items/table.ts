import { index, pgTable, uniqueIndex } from "drizzle-orm/pg-core";
import { bookingItemsColumns } from "./columns";

export const bookingItems = pgTable("booking_items", bookingItemsColumns, (t) => [
  uniqueIndex("booking_items_booking_ticket_uq").on(t.bookingId, t.ticketId),
  index("booking_items_ticket_idx").on(t.ticketId),
]);
