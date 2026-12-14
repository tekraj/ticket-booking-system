import { relations } from "drizzle-orm";
import { paymentProviderEvents } from "../payment-provider-events/table";
import { bookings } from "../bookings/table";
import { payments } from "./table";

export const paymentsRelations = relations(payments, ({ one, many }) => ({
  booking: one(bookings, {
    fields: [payments.bookingId],
    references: [bookings.id],
    relationName: "booking_payments",
  }),
  providerEvents: many(paymentProviderEvents),
}));
