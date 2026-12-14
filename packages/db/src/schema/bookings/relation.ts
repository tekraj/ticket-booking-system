import { relations } from "drizzle-orm";
import { bookingItems } from "../booking-items/table";
import { events } from "../events/table";
import { payments } from "../payments/table";
import { seatHistory } from "../seat-history/table";
import { tickets } from "../tickets/table";
import { bookings } from "./table";

export const bookingsRelations = relations(bookings, ({ one, many }) => ({
  event: one(events, { fields: [bookings.eventId], references: [events.id] }),
  items: many(bookingItems),
  tickets: many(tickets),
  payments: many(payments, { relationName: "booking_payments" }),
  activePayment: one(payments, {
    fields: [bookings.activePaymentId],
    references: [payments.id],
    relationName: "booking_active_payment",
  }),
  history: many(seatHistory),
}));
