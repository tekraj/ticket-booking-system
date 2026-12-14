import { relations } from "drizzle-orm";
import { bookings } from "../bookings/table";
import { eventTiers } from "../event-tiers/table";
import { tickets } from "../tickets/table";
import { bookingItems } from "./table";

export const bookingItemsRelations = relations(bookingItems, ({ one }) => ({
  booking: one(bookings, { fields: [bookingItems.bookingId], references: [bookings.id] }),
  ticket: one(tickets, { fields: [bookingItems.ticketId], references: [tickets.id] }),
  tier: one(eventTiers, { fields: [bookingItems.tierId], references: [eventTiers.id] }),
}));
