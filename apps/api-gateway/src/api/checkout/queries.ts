import { and, count, eq, inArray, isNull } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { bookings, payments, primary, tickets } from "@dhoomdhaam/db";
import {
  BookingStatus,
  MAX_PAYMENT_ATTEMPTS,
  PaymentStatus,
  TicketStatus,
} from "@dhoomdhaam/types";
import type { BookingTransaction, ExistingCheckout } from "@api-gateway/types/booking";

/**
 * Layer 7 (Conditional Claim at Pay):
 * Locks `AVAILABLE` ticket rows with `SELECT ... FOR UPDATE` inside the Aurora writer
 * transaction so concurrent checkouts (e.g., if Redis failover dropped a hold) serialize and
 * only one fan can claim the seats.
 */
export async function lockAvailableHeldTickets(
  tx: BookingTransaction,
  eventId: string,
  ticketIds: string[],
): Promise<boolean> {
  const lockedTickets = await tx
    .select({ id: tickets.id })
    .from(tickets)
    .where(
      and(
        eq(tickets.eventId, eventId),
        inArray(tickets.id, ticketIds),
        eq(tickets.status, TicketStatus.Available),
        isNull(tickets.bookingId),
        isNull(tickets.deletedAt),
      ),
    )
    .for("update");
  return lockedTickets.length === ticketIds.length;
}

/**
 * Locks tickets already claimed under a `HELD` booking when retrying payment (attempts 2–3).
 */
export async function lockBookingHeldTickets(
  tx: BookingTransaction,
  eventId: string,
  bookingId: string,
  ticketIds: string[],
): Promise<boolean> {
  const lockedTickets = await tx
    .select({ id: tickets.id })
    .from(tickets)
    .where(
      and(
        eq(tickets.eventId, eventId),
        eq(tickets.bookingId, bookingId),
        inArray(tickets.id, ticketIds),
        eq(tickets.status, TicketStatus.Held),
        isNull(tickets.deletedAt),
      ),
    )
    .for("update");
  return lockedTickets.length === ticketIds.length;
}

/**
 * Finds an in-progress `HELD` booking for this fan and event along with its attempt count.
 */
export async function findActiveHeldBooking(
  tx: BookingTransaction,
  eventId: string,
  userId: string,
): Promise<{ id: string; reference: string; attemptCount: number } | undefined> {
  const [booking] = await tx
    .select({ id: bookings.id, reference: bookings.reference })
    .from(bookings)
    .where(
      and(
        eq(bookings.eventId, eventId),
        eq(bookings.userId, userId),
        eq(bookings.status, BookingStatus.Held),
        isNull(bookings.deletedAt),
      ),
    )
    .limit(1);
  if (!booking) return undefined;

  const [attempts] = await tx
    .select({ total: count() })
    .from(payments)
    .where(and(eq(payments.bookingId, booking.id), isNull(payments.deletedAt)));

  return {
    id: booking.id,
    reference: booking.reference,
    attemptCount: attempts?.total ?? 0,
  };
}

/**
 * Layer 4 (Idempotency Key):
 * Looks up a completed checkout attempt by idempotency key before opening
 * a write transaction.
 */
export async function findExistingCheckout(
  idempotencyKey: string,
): Promise<ExistingCheckout | undefined> {
  const [existing] = await primary
    .select({
      eventId: payments.eventId,
      userId: payments.userId,
      reference: bookings.reference,
      bookingStatus: bookings.status,
      status: payments.status,
      amountCents: payments.amountCents,
      attemptNumber: payments.attemptNumber,
    })
    .from(payments)
    .innerJoin(bookings, eq(payments.bookingId, bookings.id))
    .where(eq(payments.idempotencyKey, idempotencyKey))
    .limit(1);
  if (!existing) return undefined;
  if (existing.status !== PaymentStatus.Succeeded && existing.status !== PaymentStatus.Failed) {
    throw new TRPCError({ code: "CONFLICT", message: "A checkout attempt is still in progress" });
  }
  const attemptsRemaining =
    existing.status === PaymentStatus.Succeeded
      ? 0
      : Math.max(0, MAX_PAYMENT_ATTEMPTS - existing.attemptNumber);
  return {
    eventId: existing.eventId,
    userId: existing.userId,
    result: {
      reference: existing.reference,
      status: existing.status,
      amountCents: existing.amountCents,
      attemptsRemaining,
      seatsReleased:
        existing.status === PaymentStatus.Failed &&
        existing.bookingStatus === BookingStatus.Released,
    },
  };
}

/**
 * Transaction-scoped idempotency lookup used to deduplicate concurrent Pay retries.
 */
export async function findCheckoutPaymentByIdempotencyKey(
  tx: BookingTransaction,
  idempotencyKey: string,
) {
  const [payment] = await tx
    .select({
      eventId: payments.eventId,
      userId: payments.userId,
      reference: bookings.reference,
      bookingStatus: bookings.status,
      status: payments.status,
      amountCents: payments.amountCents,
      attemptNumber: payments.attemptNumber,
    })
    .from(payments)
    .innerJoin(bookings, eq(payments.bookingId, bookings.id))
    .where(eq(payments.idempotencyKey, idempotencyKey))
    .limit(1);
  return payment;
}
