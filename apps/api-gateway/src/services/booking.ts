import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Hold } from "@dhoomdhaam/cache-manager";
import { bookings, db, eventTiers, events, primary, seatHistory, tickets } from "@dhoomdhaam/db";
import {
  BookingStatus,
  EventStatus,
  HoldStatus,
  MAX_TICKETS_PER_EVENT,
  SeatHistoryAction,
  TicketStatus,
  type ReserveSeatsInput,
} from "@dhoomdhaam/types";
import { countUserConfirmedTickets } from "@api-gateway/api/booking/queries";
import { HoldService } from "@api-gateway/services/holds";
import type {
  BookingTransaction,
  CreateTicketHoldResult,
  FanTicketQuotaCheck,
  PricedTicketItem,
  PublishedBookingEvent,
  ReservationResult,
  SuggestedSeat,
} from "@api-gateway/types/booking";

/**
 * Performs conditional ticket state transitions inside the regional
 *  Aurora writer transaction
 * (double-booking backstop).
 */
export class BookingService {
  constructor(private readonly holdService: HoldService) {}

  /**
   * Verifies the event is published and retrieves its owning regional cell (`cell`) and
   * booking policy limits. In multi-region EKS, only the region holding the ARC write lease
   * for `event.cell` processes holds and payments for this event.
   */
  async loadPublishedEventForBooking(eventId: string): Promise<PublishedBookingEvent | null> {
    const event = await db.query.events.findFirst({
      columns: { id: true, cell: true, holdMinutes: true, maxTicketsPerFan: true },
      where: and(
        eq(events.id, eventId),
        eq(events.status, EventStatus.Published),
        isNull(events.deletedAt),
      ),
    });
    return event ?? null;
  }

  /**
   * Enforces the per-fan, per-event ticket cap (max 8 tickets across all tiers, INCLUDING
   * tickets already purchased by this fan — api-gateway §4).
   */
  async checkFanTicketQuota(
    event: PublishedBookingEvent,
    userId: string,
    requestedCount: number,
  ): Promise<FanTicketQuotaCheck> {
    const ticketLimit = Math.min(event.maxTicketsPerFan, MAX_TICKETS_PER_EVENT);
    const confirmedCount = await countUserConfirmedTickets(event.id, userId);
    if (confirmedCount + requestedCount > ticketLimit) {
      const remainingAllowed = Math.max(0, ticketLimit - confirmedCount);
      return {
        allowed: false,
        message:
          remainingAllowed === 0
            ? `You have already reached the ${ticketLimit}-ticket limit for this event`
            : `You can reserve at most ${remainingAllowed} more ticket${remainingAllowed === 1 ? "" : "s"} for this event (limit ${ticketLimit} total)`,
      };
    }
    return { allowed: true };
  }

  /**
   * Loads requested seated tickets + GA candidate tickets and their locked tier prices
   * in minimal queries (no DB writes during Reserve).
   */
  async resolveAndPriceTickets(
    eventId: string,
    seatIds: string[],
    gaQuantity: number,
    currentHold?: Hold,
  ): Promise<
    | { ok: true; ticketIds: string[]; items: PricedTicketItem[] }
    | { ok: false; reason: "seat_unavailable" | "ga_unavailable" }
  > {
    const seatedItems =
      seatIds.length === 0
        ? []
        : await db
            .select({
              ticketId: tickets.id,
              seatId: tickets.seatId,
              tierId: eventTiers.id,
              priceCents: eventTiers.priceCents,
            })
            .from(tickets)
            .innerJoin(eventTiers, eq(tickets.tierId, eventTiers.id))
            .where(
              and(
                eq(tickets.eventId, eventId),
                inArray(tickets.id, seatIds),
                eq(tickets.status, TicketStatus.Available),
                isNull(tickets.deletedAt),
                isNull(eventTiers.deletedAt),
              ),
            );

    if (seatedItems.length !== seatIds.length || seatedItems.some((item) => item.seatId === null)) {
      return { ok: false, reason: "seat_unavailable" };
    }

    const gaTicketIds = await this.holdService.selectGeneralAdmissionTicketIds(
      eventId,
      gaQuantity,
      currentHold,
    );
    if (gaTicketIds.length !== gaQuantity) {
      return { ok: false, reason: "ga_unavailable" };
    }

    const gaItems =
      gaTicketIds.length === 0
        ? []
        : await db
            .select({
              ticketId: tickets.id,
              tierId: eventTiers.id,
              priceCents: eventTiers.priceCents,
            })
            .from(tickets)
            .innerJoin(eventTiers, eq(tickets.tierId, eventTiers.id))
            .where(
              and(
                eq(tickets.eventId, eventId),
                inArray(tickets.id, gaTicketIds),
                eq(tickets.status, TicketStatus.Available),
                isNull(tickets.deletedAt),
                isNull(eventTiers.deletedAt),
              ),
            );

    if (gaItems.length !== gaTicketIds.length) {
      return { ok: false, reason: "ga_unavailable" };
    }

    const items: PricedTicketItem[] = [
      ...seatedItems.map(({ ticketId, tierId, priceCents }) => ({
        ticketId,
        tierId,
        priceCents,
      })),
      ...gaItems,
    ];
    return {
      ok: true,
      ticketIds: [...seatIds, ...gaTicketIds],
      items,
    };
  }

  /**
   * Database-first release for any `HELD` booking owned by this fan when they explicitly release
   * their hold after a failed payment attempt ( free DB seats before Redis).
   */
  async releasePendingDbBooking(eventId: string, userId: string): Promise<void> {
    await primary.transaction(async (tx) => {
      const [heldBooking] = await tx
        .select({ id: bookings.id })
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
      if (!heldBooking) return;

      const freedTickets = await tx
        .update(tickets)
        .set({ status: TicketStatus.Available, bookingId: null })
        .where(
          and(
            eq(tickets.eventId, eventId),
            eq(tickets.bookingId, heldBooking.id),
            eq(tickets.status, TicketStatus.Held),
            isNull(tickets.deletedAt),
          ),
        )
        .returning({ id: tickets.id });

      await tx
        .update(bookings)
        .set({ status: BookingStatus.Released, closedAt: new Date() })
        .where(eq(bookings.id, heldBooking.id));

      if (freedTickets.length > 0) {
        await tx.insert(seatHistory).values(
          freedTickets.map((ticket) => ({
            eventId,
            ticketId: ticket.id,
            action: SeatHistoryAction.Released,
            actor: "web-user-release",
          })),
        );
      }
    });
  }

  toReservationResult(hold: Hold): ReservationResult {
    return {
      holdId: hold.id,
      eventId: hold.eventId,
      ticketIds: hold.ticketIds,
      ticketCount: hold.ticketIds.length,
      amountCents: hold.items.reduce((amount, item) => amount + item.priceCents, 0),
      expiresAtMs: hold.expiresAtMs,
    };
  }

  formatConflictMessage(base: string, suggestedSeats: SuggestedSeat[]): string {
    if (suggestedSeats.length === 0) return base;
    const labels = suggestedSeats.map((seat) => `${seat.row}${seat.number}`).join(", ");
    return `${base}. Nearby available seats: ${labels}`;
  }

  async createTicketHold(
    input: ReserveSeatsInput,
    event: PublishedBookingEvent,
    userId: string,
  ): Promise<CreateTicketHoldResult> {
    const activeHold = await this.holdService.getActiveHoldForFan(event.id, userId);
    if (!activeHold) {
      // An expired or missing Redis hold must not keep its failed-payment booking's tickets held.
      await this.releasePendingDbBooking(event.id, userId);
    }

    const requestedCount = input.seatIds.length + input.gaQuantity;
    const quota = await this.checkFanTicketQuota(event, userId, requestedCount);
    if (!quota.allowed) {
      return { ok: false, reason: "ticket_quota_exceeded", message: quota.message };
    }

    if (activeHold) {
      // Quota passed; release the pending DB booking before repricing.
      await this.releasePendingDbBooking(event.id, userId);
    }

    const priced = await this.resolveAndPriceTickets(event.id, input.seatIds, input.gaQuantity);
    if (!priced.ok) {
      if (priced.reason === "ga_unavailable") {
        return { ok: false, reason: "ga_unavailable" };
      }
      const alternatives = await this.holdService.findNearestAvailableSeats(
        event.id,
        input.seatIds,
      );
      return { ok: false, reason: "seat_unavailable", suggestedSeats: alternatives };
    }

    const hold: Hold = {
      id: input.idempotencyKey,
      eventId: event.id,
      userId,
      ticketIds: priced.ticketIds,
      items: priced.items,
      expiresAtMs: Date.now() + event.holdMinutes * 60_000,
      idempotencyKey: input.idempotencyKey,
      revision: 0,
      status: HoldStatus.Held,
    };

    const reserved = await this.holdService.claimTicketHold(hold);
    if (reserved.userId !== userId) {
      return { ok: false, reason: "hold_in_use" };
    }
    if (reserved.status !== HoldStatus.Held) {
      return { ok: false, reason: "reservation_closed" };
    }
    return { ok: true, reservation: this.toReservationResult(reserved) };
  }

  /** Claims free tickets as `HELD` for a booking on an initial failed payment attempt. */
  async claimHeldTickets(
    tx: BookingTransaction,
    eventId: string,
    ticketIds: string[],
    bookingId: string,
  ): Promise<string[] | null> {
    const claimed = await tx
      .update(tickets)
      .set({ status: TicketStatus.Held, bookingId })
      .where(
        and(
          eq(tickets.eventId, eventId),
          inArray(tickets.id, ticketIds),
          eq(tickets.status, TicketStatus.Available),
          isNull(tickets.bookingId),
          isNull(tickets.deletedAt),
        ),
      )
      .returning({ id: tickets.id });
    if (claimed.length !== ticketIds.length) return null;
    return claimed.map((ticket) => ticket.id);
  }

  /**
   * Conditionally marks tickets `SOLD` (all-or-nothing) from either `AVAILABLE` (first payment
   * attempt) or `HELD` owned by `bookingId` (retry after an earlier declined payment).
   */
  async markHeldTicketsSold(
    tx: BookingTransaction,
    eventId: string,
    ticketIds: string[],
    bookingId: string,
    expectedStatus: TicketStatus.Available | TicketStatus.Held = TicketStatus.Available,
  ): Promise<string[] | null> {
    const soldTickets = await tx
      .update(tickets)
      .set({ status: TicketStatus.Sold, bookingId })
      .where(
        and(
          eq(tickets.eventId, eventId),
          inArray(tickets.id, ticketIds),
          eq(tickets.status, expectedStatus),
          expectedStatus === TicketStatus.Held
            ? eq(tickets.bookingId, bookingId)
            : isNull(tickets.bookingId),
          isNull(tickets.deletedAt),
        ),
      )
      .returning({ id: tickets.id });
    if (soldTickets.length !== ticketIds.length) return null;
    return soldTickets.map((ticket) => ticket.id);
  }

  /** Frees tickets back to `AVAILABLE` in the same transaction as the 3rd payment failure. */
  async releaseBookingTickets(
    tx: BookingTransaction,
    eventId: string,
    bookingId: string,
  ): Promise<string[]> {
    const freed = await tx
      .update(tickets)
      .set({ status: TicketStatus.Available, bookingId: null })
      .where(
        and(
          eq(tickets.eventId, eventId),
          eq(tickets.bookingId, bookingId),
          eq(tickets.status, TicketStatus.Held),
          isNull(tickets.deletedAt),
        ),
      )
      .returning({ id: tickets.id });
    return freed.map((ticket) => ticket.id);
  }
}
