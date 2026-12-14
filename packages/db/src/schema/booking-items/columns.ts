import { integer, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import { id, restrict, timestamps } from "../columns";
import { bookings } from "../bookings/table";
import { eventTiers } from "../event-tiers/table";
import { tickets } from "../tickets/table";

export const bookingItemsColumns = {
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
};
