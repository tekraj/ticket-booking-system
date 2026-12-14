import { sql } from "drizzle-orm";
import {
  char,
  check,
  index,
  integer,
  pgTable,
  smallint,
  text,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import {
  DEFAULT_CURRENCY,
  MAX_PAYMENT_ATTEMPTS,
  PAYMENT_STATUSES,
} from "../../constants/payments.js";
import { enumLiteral, id, literal, oneOf, restrict, timestamps, timestamptz } from "../columns.js";
import { bookings } from "./bookings.js";

export const payments = pgTable(
  "payments",
  {
    id: id(),
    bookingId: uuid("booking_id")
      .notNull()
      .references((): AnyPgColumn => bookings.id, restrict),
    eventId: uuid("event_id").notNull(),
    userId: uuid("user_id").notNull(),
    attemptNumber: smallint("attempt_number").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    status: text("status", { enum: PAYMENT_STATUSES }).notNull().default(PAYMENT_STATUSES[0]),
    provider: text("provider").notNull(),
    providerPaymentId: text("provider_payment_id"),
    amountCents: integer("amount_cents").notNull(),
    currency: char("currency", { length: 3 }).notNull().default(DEFAULT_CURRENCY),
    failureReason: text("failure_reason"),
    refundIdempotencyKey: text("refund_idempotency_key"),
    completedAt: timestamptz("completed_at"),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("payments_booking_attempt_uq").on(t.bookingId, t.attemptNumber),
    uniqueIndex("payments_idempotency_key_uq").on(t.idempotencyKey),
    uniqueIndex("payments_provider_payment_uq").on(t.provider, t.providerPaymentId),
    uniqueIndex("payments_refund_idempotency_key_uq").on(t.refundIdempotencyKey),
    uniqueIndex("payments_one_in_progress_uq")
      .on(t.bookingId)
      .where(
        sql`${t.status} in (${enumLiteral(PAYMENT_STATUSES[0])}, ${enumLiteral(PAYMENT_STATUSES[1])})`,
      ),
    uniqueIndex("payments_one_success_uq")
      .on(t.bookingId)
      .where(sql`${t.status} = ${enumLiteral(PAYMENT_STATUSES[2])}`),
    index("payments_initiated_idx")
      .on(t.createdAt)
      .where(sql`${t.status} = ${enumLiteral(PAYMENT_STATUSES[0])}`),
    index("payments_provider_created_idx").on(t.provider, t.createdAt),
    check("payments_status_check", oneOf(t.status, PAYMENT_STATUSES)),
    check(
      "payments_attempt_number_check",
      sql`${t.attemptNumber} between 1 and ${literal(MAX_PAYMENT_ATTEMPTS)}`,
    ),
  ],
);
