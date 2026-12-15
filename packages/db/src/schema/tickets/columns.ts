import { text, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import { TicketStatus } from "../../constants/events";
import { enumValues, id, restrict, timestamps } from "../columns";
import { bookings } from "../bookings/table";
import { events } from "../events/table";
import { eventTiers } from "../event-tiers/table";
import { seatMapSeats } from "../seat-map-seats/table";
import { seatMapSections } from "../seat-map-sections/table";

export const ticketsColumns = {
  id: id(),
  eventId: uuid("event_id")
    .notNull()
    .references(() => events.id, restrict),
  tierId: uuid("tier_id").references(() => eventTiers.id, restrict),
  sectionId: uuid("section_id")
    .notNull()
    .references(() => seatMapSections.id, restrict),
  seatId: uuid("seat_id").references(() => seatMapSeats.id, restrict),
  status: text("status", { enum: enumValues(TicketStatus) })
    .notNull()
    .default(TicketStatus.Available),
  bookingId: uuid("booking_id").references((): AnyPgColumn => bookings.id, restrict),
  ...timestamps(),
};
