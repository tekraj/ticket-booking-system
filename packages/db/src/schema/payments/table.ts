import { sql } from "drizzle-orm";
import { check, index, pgTable, uniqueIndex } from "drizzle-orm/pg-core";
import { MAX_PAYMENT_ATTEMPTS, PaymentStatus } from "../../constants/payments";
import { enumLiteral, literal, oneOf } from "../columns";
import { paymentsColumns } from "./columns";

export const payments = pgTable("payments", paymentsColumns, (t) => [
  uniqueIndex("payments_booking_attempt_uq").on(t.bookingId, t.attemptNumber),
  uniqueIndex("payments_idempotency_key_uq").on(t.idempotencyKey),
  uniqueIndex("payments_provider_payment_uq").on(t.provider, t.providerPaymentId),
  uniqueIndex("payments_refund_idempotency_key_uq").on(t.refundIdempotencyKey),
  uniqueIndex("payments_one_in_progress_uq")
    .on(t.bookingId)
    .where(
      sql`${t.status} in (${enumLiteral(PaymentStatus.Initiated)}, ${enumLiteral(PaymentStatus.Processing)})`,
    ),
  uniqueIndex("payments_one_success_uq")
    .on(t.bookingId)
    .where(sql`${t.status} = ${enumLiteral(PaymentStatus.Succeeded)}`),
  index("payments_initiated_idx")
    .on(t.createdAt)
    .where(sql`${t.status} = ${enumLiteral(PaymentStatus.Initiated)}`),
  index("payments_provider_created_idx").on(t.provider, t.createdAt),
  check("payments_status_check", oneOf(t.status, Object.values(PaymentStatus))),
  check(
    "payments_attempt_number_check",
    sql`${t.attemptNumber} between 1 and ${literal(MAX_PAYMENT_ATTEMPTS)}`,
  ),
]);
