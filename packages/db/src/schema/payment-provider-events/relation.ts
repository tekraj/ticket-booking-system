import { relations } from "drizzle-orm";
import { payments } from "../payments/table";
import { paymentProviderEvents } from "./table";

export const paymentProviderEventsRelations = relations(paymentProviderEvents, ({ one }) => ({
  payment: one(payments, {
    fields: [paymentProviderEvents.paymentId],
    references: [payments.id],
  }),
}));
