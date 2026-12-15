import { and, eq, inArray, isNull } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { tickets } from "@dhoomdhaam/db";
import { TicketStatus } from "@dhoomdhaam/types";
import type { BookingTransaction } from "@api-gateway/types/booking";

export class BookingService {
  async markHeldTicketsSold(
    tx: BookingTransaction,
    eventId: string,
    ticketIds: string[],
    bookingId: string,
  ): Promise<string[]> {
    // Update conditionally and require the complete hold to be sold.
    const soldTickets = await tx
      .update(tickets)
      .set({ status: TicketStatus.Sold, bookingId })
      .where(
        and(
          eq(tickets.eventId, eventId),
          inArray(tickets.id, ticketIds),
          eq(tickets.status, TicketStatus.Available),
          isNull(tickets.deletedAt),
        ),
      )
      .returning({ id: tickets.id });
    if (soldTickets.length !== ticketIds.length) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "One or more tickets could not be confirmed",
      });
    }
    return soldTickets.map((ticket) => ticket.id);
  }
}
