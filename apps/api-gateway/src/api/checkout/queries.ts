import { and, eq, inArray, isNull } from "drizzle-orm";
import { bookings, payments, primary, tickets } from "@dhoomdhaam/db";
import { TRPCError } from "@trpc/server";
import { PaymentStatus, TicketStatus } from "@dhoomdhaam/types";
import type { ExistingCheckout, BookingTransaction } from "@api-gateway/types/booking";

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
        isNull(tickets.deletedAt),
      ),
    )
    .for("update");
  return lockedTickets.length === ticketIds.length;
}

export async function findExistingCheckout(holdId: string): Promise<ExistingCheckout | undefined> {
  const [existing] = await primary
    .select({
      eventId: payments.eventId,
      userId: payments.userId,
      reference: bookings.reference,
      status: payments.status,
      amountCents: payments.amountCents,
    })
    .from(payments)
    .innerJoin(bookings, eq(payments.bookingId, bookings.id))
    .where(eq(payments.idempotencyKey, holdId))
    .limit(1);
  if (!existing) return undefined;
  if (existing.status !== PaymentStatus.Succeeded && existing.status !== PaymentStatus.Failed) {
    throw new TRPCError({ code: "CONFLICT", message: "A checkout attempt is still in progress" });
  }
  return {
    eventId: existing.eventId,
    userId: existing.userId,
    result: {
      reference: existing.reference,
      status: existing.status,
      amountCents: existing.amountCents,
    },
  };
}

export async function findCheckoutPaymentByIdempotencyKey(tx: BookingTransaction, holdId: string) {
  const [payment] = await tx
    .select({
      eventId: payments.eventId,
      userId: payments.userId,
      reference: bookings.reference,
      status: payments.status,
      amountCents: payments.amountCents,
    })
    .from(payments)
    .innerJoin(bookings, eq(payments.bookingId, bookings.id))
    .where(eq(payments.idempotencyKey, holdId))
    .limit(1);
  return payment;
}
