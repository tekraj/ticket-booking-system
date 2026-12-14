import { index, integer, pgTable, uniqueIndex, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import { id, restrict, timestamps } from "../columns.js";
import { bookings } from "./bookings.js";
import { eventTiers } from "./event-tiers.js";
import { tickets } from "./tickets.js";

export const bookingItems = pgTable(
  "booking_items",
  {
    id: id(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id, restrict),
    ticketId: uuid("ticket_id")
      .notNull()
      .references((): AnyPgColumn => tickets.id, restrict),
    tierId: uuid("tier_id")
      .notNull()
      .references((): AnyPgColumn => eventTiers.id, restrict),
    priceCents: integer("price_cents").notNull(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("booking_items_booking_ticket_uq").on(t.bookingId, t.ticketId),
    index("booking_items_ticket_idx").on(t.ticketId),
  ],
);
