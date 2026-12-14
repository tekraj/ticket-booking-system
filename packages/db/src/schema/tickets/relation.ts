import { relations } from "drizzle-orm";
import { bookingItems } from "../booking-items/table";
import { bookings } from "../bookings/table";
import { eventTiers } from "../event-tiers/table";
import { events } from "../events/table";
import { seatHistory } from "../seat-history/table";
import { seatMapSeats } from "../seat-map-seats/table";
import { seatMapSections } from "../seat-map-sections/table";
import { tickets } from "./table";

export const ticketsRelations = relations(tickets, ({ one, many }) => ({
  event: one(events, { fields: [tickets.eventId], references: [events.id] }),
  tier: one(eventTiers, { fields: [tickets.tierId], references: [eventTiers.id] }),
  section: one(seatMapSections, {
    fields: [tickets.sectionId],
    references: [seatMapSections.id],
  }),
  seat: one(seatMapSeats, { fields: [tickets.seatId], references: [seatMapSeats.id] }),
  booking: one(bookings, { fields: [tickets.bookingId], references: [bookings.id] }),
  bookingItems: many(bookingItems),
  history: many(seatHistory),
}));
