import { and, eq, isNull } from "drizzle-orm";
import { bookingItems, bookings, payments, primary } from "@dhoomdhaam/db";
import { TRPCError } from "@trpc/server";
import type { ExistingCheckout } from "@api-gateway/types/booking";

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
  if (existing.status !== "SUCCEEDED" && existing.status !== "FAILED") {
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

export async function listUserTicketIds(eventId: string, userId: string): Promise<string[]> {
  const rows = await primary
    .select({ ticketId: bookingItems.ticketId })
    .from(bookingItems)
    .innerJoin(bookings, eq(bookingItems.bookingId, bookings.id))
    .where(
      and(
        eq(bookings.eventId, eventId),
        eq(bookings.userId, userId),
        eq(bookings.status, "CONFIRMED"),
        isNull(bookings.deletedAt),
        isNull(bookingItems.deletedAt),
      ),
    );
  return rows.map(({ ticketId }) => ticketId);
}
