import { and, count, eq, isNull } from "drizzle-orm";
import { bookingItems, bookings, db, primary } from "@dhoomdhaam/db";
import { BookingStatus } from "@dhoomdhaam/types";
import { HoldService } from "@api-gateway/services/holds";
import type { ReservationResult } from "@api-gateway/types/booking";

const holdService = new HoldService();

/**
 * Browse / My Bookings flow:
 * Reads the fan's confirmed tickets for an event from the regional read database (`db`).
 */
export async function listUserTicketIds(eventId: string, userId: string): Promise<string[]> {
  const rows = await db
    .select({ ticketId: bookingItems.ticketId })
    .from(bookingItems)
    .innerJoin(bookings, eq(bookingItems.bookingId, bookings.id))
    .where(
      and(
        eq(bookings.eventId, eventId),
        eq(bookings.userId, userId),
        eq(bookings.status, BookingStatus.Confirmed),
        isNull(bookings.deletedAt),
        isNull(bookingItems.deletedAt),
      ),
    );
  return rows.map(({ ticketId }) => ticketId);
}

/**
 * Counts tickets the fan has already purchased (`CONFIRMED`) on the primary write shard
 * so Reserve / hold updates enforce the per-fan, per-event 8-ticket cap accurately.
 */
export async function countUserConfirmedTickets(eventId: string, userId: string): Promise<number> {
  const [row] = await primary
    .select({ total: count() })
    .from(bookingItems)
    .innerJoin(bookings, eq(bookingItems.bookingId, bookings.id))
    .where(
      and(
        eq(bookings.eventId, eventId),
        eq(bookings.userId, userId),
        eq(bookings.status, BookingStatus.Confirmed),
        isNull(bookings.deletedAt),
        isNull(bookingItems.deletedAt),
      ),
    );
  return row?.total ?? 0;
}

/**
 * Returns the fan's currently active Redis hold for an event (if any) so the web app
 * can restore an in-progress reservation on page load without mutating state.
 */
export async function getActiveHoldForEvent(
  eventId: string,
  userId: string,
): Promise<ReservationResult | null> {
  const hold = await holdService.getActiveHoldForFan(eventId, userId);
  if (!hold) return null;
  return {
    holdId: hold.id,
    eventId: hold.eventId,
    ticketIds: hold.ticketIds,
    ticketCount: hold.ticketIds.length,
    amountCents: hold.items.reduce((amount, item) => amount + item.priceCents, 0),
    expiresAtMs: hold.expiresAtMs,
  };
}
