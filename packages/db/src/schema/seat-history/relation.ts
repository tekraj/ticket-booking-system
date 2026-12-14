import { relations } from "drizzle-orm";
import { bookings } from "../bookings/table";
import { events } from "../events/table";
import { payments } from "../payments/table";
import { tickets } from "../tickets/table";
import { seatHistory } from "./table";

export const seatHistoryRelations = relations(seatHistory, ({ one }) => ({
  event: one(events, { fields: [seatHistory.eventId], references: [events.id] }),
  booking: one(bookings, { fields: [seatHistory.bookingId], references: [bookings.id] }),
  ticket: one(tickets, { fields: [seatHistory.ticketId], references: [tickets.id] }),
  payment: one(payments, { fields: [seatHistory.paymentId], references: [payments.id] }),
}));
