import { char, integer, smallint, text, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import { DEFAULT_CURRENCY, PaymentStatus } from "../../constants/payments";
import { enumValues, id, restrict, timestamps, timestamptz } from "../columns";
import { bookings } from "../bookings/table";

export const paymentsColumns = {
  id: id(),
  bookingId: uuid("booking_id")
    .notNull()
    .references((): AnyPgColumn => bookings.id, restrict),
  eventId: uuid("event_id").notNull(),
  userId: uuid("user_id").notNull(),
  attemptNumber: smallint("attempt_number").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  status: text("status", { enum: enumValues(PaymentStatus) })
    .notNull()
    .default(PaymentStatus.Initiated),
  provider: text("provider").notNull(),
  providerPaymentId: text("provider_payment_id"),
  amountCents: integer("amount_cents").notNull(),
  currency: char("currency", { length: 3 }).notNull().default(DEFAULT_CURRENCY),
  failureReason: text("failure_reason"),
  refundIdempotencyKey: text("refund_idempotency_key"),
  completedAt: timestamptz("completed_at"),
  ...timestamps(),
};
