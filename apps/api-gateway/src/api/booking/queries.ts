import { and, eq, isNull } from "drizzle-orm";
import { bookingItems, bookings, primary } from "@dhoomdhaam/db";
import { BookingStatus } from "@dhoomdhaam/types";

export async function listUserTicketIds(eventId: string, userId: string): Promise<string[]> {
  const rows = await primary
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
