import { and, eq, inArray, isNull } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { eventTiers, events, primary, tickets } from "@dhoomdhaam/db";
import {
  EventStatus,
  HoldStatus,
  MAX_TICKETS_PER_EVENT,
  HoldSyncStatus,
  type ReleaseInput,
  type ReserveInput,
  ResourceSynchronizationStatus,
  type SyncHoldInput,
  TicketStatus,
} from "@dhoomdhaam/types";
import type { Hold } from "@dhoomdhaam/cache-manager";
import type { ReservationResult, SyncHoldResult } from "@api-gateway/types/booking";
import type { WebUser } from "@api-gateway/types/web-user";
import { HoldConflictError } from "@api-gateway/utils/hold-utils";
import { HoldService } from "@api-gateway/services/holds";

const holdService = new HoldService();

/**
 * Validate the requested seats and GA quantity against the database,
 *  then let Redis atomically claim the complete set as a temporary hold.
 * The database reads are only a snapshot; checkout  locks and rechecks every
 *  ticket in the writer before it can record a sale.
 */
export async function reserveTickets(
  input: ReserveInput,
  user: WebUser,
): Promise<ReservationResult> {
  // Only published, non-deleted events can enter the reservation flow.
  const event = await primary.query.events.findFirst({
    columns: { id: true, holdMinutes: true, maxTicketsPerFan: true },
    where: and(
      eq(events.id, input.eventId),
      eq(events.status, EventStatus.Published),
      isNull(events.deletedAt),
    ),
  });
  if (!event) throw new TRPCError({ code: "NOT_FOUND", message: "Event is not available" });

  const ticketCount = input.seatIds.length + input.gaQuantity;
  const ticketLimit = Math.min(event.maxTicketsPerFan, MAX_TICKETS_PER_EVENT);
  if (ticketCount > ticketLimit) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `You can reserve at most ${ticketLimit} tickets for this event`,
    });
  }

  // Confirm the requested seat IDs still refer to available seated tickets in this event.
  // This read improves the error returned to the fan; Redis resolves races between this check
  // and the eventual claim.
  const seatedTickets =
    input.seatIds.length === 0
      ? []
      : await primary
          .select({
            id: tickets.id,
            seatId: tickets.seatId,
            tierId: tickets.tierId,
          })
          .from(tickets)
          .where(
            and(
              eq(tickets.eventId, event.id),
              inArray(tickets.id, input.seatIds),
              eq(tickets.status, TicketStatus.Available),
              isNull(tickets.deletedAt),
            ),
          );
  if (
    seatedTickets.length !== input.seatIds.length ||
    seatedTickets.some((ticket) => !ticket.seatId)
  ) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "One or more selected seats are unavailable",
    });
  }

  // Pick candidate GA ticket IDs;
  // the subsequent atomic Redis claim decides which fan owns them.
  const gaTicketIds = await holdService.selectGeneralAdmissionTicketIds(event.id, input.gaQuantity);
  if (gaTicketIds.length !== input.gaQuantity) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "There are not enough General Admission tickets available",
    });
  }

  const ticketIds = [...input.seatIds, ...gaTicketIds];
  // Capture the tier and price for this exact set so the hold and eventual
  //  checkout use the same
  // selected tickets and quoted amount.
  const items = await primary
    .select({
      ticketId: tickets.id,
      tierId: eventTiers.id,
      priceCents: eventTiers.priceCents,
    })
    .from(tickets)
    .innerJoin(eventTiers, eq(tickets.tierId, eventTiers.id))
    .where(
      and(
        eq(tickets.eventId, event.id),
        inArray(tickets.id, ticketIds),
        eq(tickets.status, TicketStatus.Available),
        isNull(tickets.deletedAt),
        isNull(eventTiers.deletedAt),
      ),
    );
  if (items.length !== ticketIds.length) {
    throw new TRPCError({ code: "CONFLICT", message: "One or more tickets are unavailable" });
  }

  const hold = {
    id: input.idempotencyKey,
    eventId: event.id,
    userId: user.id,
    ticketIds,
    items,
    expiresAtMs: Date.now() + event.holdMinutes * 60_000,
    idempotencyKey: input.idempotencyKey,
    revision: 0,
    status: HoldStatus.Held,
  };
  try {
    // Redis claims all ticket keys in one script,
    // or none if another hold already owns one.
    const reserved = await holdService.claimTicketHold(hold);
    if (reserved.userId !== user.id) {
      throw new TRPCError({ code: "CONFLICT", message: "This ticket hold is already in use" });
    }
    if (reserved.status !== HoldStatus.Held) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "This reservation has already been completed or released",
      });
    }
    return {
      holdId: reserved.id,
      eventId: reserved.eventId,
      ticketIds: reserved.ticketIds,
      ticketCount: reserved.ticketIds.length,
      amountCents: reserved.items.reduce((amount, item) => amount + item.priceCents, 0),
      expiresAtMs: reserved.expiresAtMs,
    };
  } catch (error) {
    if (error instanceof HoldConflictError) {
      throw new TRPCError({ code: "CONFLICT", message: error.message });
    }
    throw error;
  }
}

function reservationResult(hold: NonNullable<Awaited<Hold>>): ReservationResult {
  return {
    holdId: hold.id,
    eventId: hold.eventId,
    ticketIds: hold.ticketIds,
    ticketCount: hold.ticketIds.length,
    amountCents: hold.items.reduce((amount, item) => amount + item.priceCents, 0),
    expiresAtMs: hold.expiresAtMs,
  };
}

/**
 * Apply a newer seat-selection revision to an existing hold. Validate the desired ticket set,
 * then let Redis atomically check revision and ownership before replacing the hold's ticket keys.
 */
export async function syncTicketSelection(
  input: SyncHoldInput,
  user: WebUser,
): Promise<SyncHoldResult> {
  // Synchronize edits to an existing client hold; Redis uses the revision to reject stale updates.
  const event = await primary.query.events.findFirst({
    columns: { id: true, holdMinutes: true, maxTicketsPerFan: true },
    where: and(
      eq(events.id, input.eventId),
      eq(events.status, EventStatus.Published),
      isNull(events.deletedAt),
    ),
  });
  if (!event) throw new TRPCError({ code: "NOT_FOUND", message: "Event is not available" });

  const ticketCount = input.seatIds.length + input.gaQuantity;
  const ticketLimit = Math.min(event.maxTicketsPerFan, MAX_TICKETS_PER_EVENT);
  if (ticketCount > ticketLimit) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `You can reserve at most ${ticketLimit} tickets for this event`,
    });
  }

  // A hold belongs to one user. Do not expose or modify another user's reservation.
  const current = await holdService.getHold(event.id, input.holdId);
  if (current && current.userId !== user.id) {
    return { status: HoldSyncStatus.Conflict, reservation: null };
  }
  if (current && (current.status !== HoldStatus.Held || current.expiresAtMs <= Date.now())) {
    if (current.status === HoldStatus.Held) {
      await holdService.releaseHold(current, HoldStatus.Available);
    }
    return {
      status: HoldSyncStatus.Conflict,
      reservation: null,
    };
  }

  // Validate the new seat selection before attempting the all-or-nothing Redis update.
  const seatedTickets =
    input.seatIds.length === 0
      ? []
      : await primary
          .select({
            id: tickets.id,
            seatId: tickets.seatId,
          })
          .from(tickets)
          .where(
            and(
              eq(tickets.eventId, event.id),
              inArray(tickets.id, input.seatIds),
              eq(tickets.status, TicketStatus.Available),
              isNull(tickets.deletedAt),
            ),
          );
  if (
    seatedTickets.length !== input.seatIds.length ||
    seatedTickets.some((ticket) => ticket.seatId === null)
  ) {
    return {
      status: HoldSyncStatus.Conflict,
      reservation: current ? reservationResult(current) : null,
    };
  }

  // Prefer GA tickets already owned by this hold, then consider unheld candidates.
  const gaTicketIds = await holdService.selectGeneralAdmissionTicketIds(
    event.id,
    input.gaQuantity,
    current,
  );
  if (gaTicketIds.length !== input.gaQuantity) {
    return {
      status: HoldSyncStatus.Conflict,
      reservation: current ? reservationResult(current) : null,
    };
  }

  const ticketIds = [...input.seatIds, ...gaTicketIds];
  const items =
    ticketIds.length === 0
      ? []
      : await primary
          .select({
            ticketId: tickets.id,
            tierId: eventTiers.id,
            priceCents: eventTiers.priceCents,
          })
          .from(tickets)
          .innerJoin(eventTiers, eq(tickets.tierId, eventTiers.id))
          .where(
            and(
              eq(tickets.eventId, event.id),
              inArray(tickets.id, ticketIds),
              eq(tickets.status, TicketStatus.Available),
              isNull(tickets.deletedAt),
              isNull(eventTiers.deletedAt),
            ),
          );
  if (items.length !== ticketIds.length) {
    return {
      status: HoldSyncStatus.Conflict,
      reservation: current ? reservationResult(current) : null,
    };
  }

  const hold: Hold = {
    id: input.holdId,
    eventId: event.id,
    userId: user.id,
    ticketIds,
    items,
    expiresAtMs: current?.expiresAtMs ?? Date.now() + event.holdMinutes * 60_000,
    idempotencyKey: input.holdId,
    revision: input.revision,
    status: ticketIds.length > 0 ? HoldStatus.Held : HoldStatus.Available,
  };
  // Redis checks the revision and ticket ownership atomically before changing this hold.
  const synchronized = await holdService.synchronizeTicketHold(hold, ticketIds);
  if (synchronized.status === ResourceSynchronizationStatus.Conflict) {
    return {
      status: HoldSyncStatus.Conflict,
      reservation:
        synchronized.hold?.status === HoldStatus.Held ? reservationResult(synchronized.hold) : null,
    };
  }
  return {
    status: HoldSyncStatus.Updated,
    reservation:
      synchronized.hold?.status === HoldStatus.Held ? reservationResult(synchronized.hold) : null,
  };
}

/** Release an active Redis hold when requested by its owner; repeated or foreign releases do nothing. */
export async function releaseTickets(
  input: ReleaseInput,
  user: WebUser,
): Promise<{ released: boolean }> {
  // Only the owner ca release the hold.
  // Finalizing it in Redis frees its ticket keys atomically.
  const hold = await holdService.getHold(input.eventId, input.holdId);
  if (hold && hold.userId !== user.id) return { released: false };
  if (hold?.status === HoldStatus.Held) {
    await holdService.releaseHold(hold, HoldStatus.Available);
  }
  return { released: hold?.status === HoldStatus.Held };
}
