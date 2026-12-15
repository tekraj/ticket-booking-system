import { TRPCError } from "@trpc/server";
import type { Hold } from "@dhoomdhaam/cache-manager";
import {
  HoldStatus,
  HoldUpdateStatus,
  ResourceSynchronizationStatus,
  type ReleaseHoldInput,
  type ReserveSeatsInput,
  type UpdateSeatHoldInput,
} from "@dhoomdhaam/types";
import { BookingService } from "@api-gateway/services/booking";
import { HoldService } from "@api-gateway/services/holds";
import type { ReserveSeatsResult, UpdateHoldResult } from "@api-gateway/types/booking";
import type { WebUser } from "@api-gateway/types/web-user";
import { ActiveHoldExistsError, HoldConflictError } from "@api-gateway/utils/hold-utils";

const holdService = new HoldService();
const bookingService = new BookingService(holdService);

function hasTicketsToContinue(
  input: Pick<ReserveSeatsInput, "seatIds" | "gaQuantity">,
  heldSeats: { ticketId: string }[],
): boolean {
  const heldSeatIds = new Set(heldSeats.map((seat) => seat.ticketId));
  return input.gaQuantity > 0 || input.seatIds.some((seatId) => !heldSeatIds.has(seatId));
}

function throwUnavailableSelectionConflict(
  input: Pick<ReserveSeatsInput, "seatIds" | "gaQuantity">,
): never {
  throw new TRPCError({
    code: "CONFLICT",
    message:
      input.seatIds.length === 1 && input.gaQuantity === 0
        ? "The selected seat is already held by another fan."
        : "None of the selected seats are available.",
  });
}

/**
 * ============================================================================
 * RESERVE FLOW (Preventing Double-Booking)
 * ============================================================================
 * Creates a 10-minute temporary hold purely in the event's cell Redis (zero DB
 * writes; Postgres is touched only at Pay/Checkout).
 *
 * Double-booking layers enforced here:
 * - Layer 1: Event verified in its owning regional cell (`event.cell`).
 * - Layer 3: Per-fan, per-event Redis rate limit.
 * - Layer 5: Short per-fan, per-event Redis lock ("one action at a time").
 * - Layer 4: Idempotency key claimed atomically in Redis (retries return same hold).
 * - Layer 6: Atomic all-or-nothing Redis Lua hold + single active hold per fan;
 *            partial conflicts return held-seat details, and fully unavailable
 *            selections return a conflict.
 */
export async function reserveSeats(
  input: ReserveSeatsInput,
  user: WebUser,
): Promise<ReserveSeatsResult> {
  //Rate-limit booking requests per fan & event in Redis.
  const rateLimitPassed = await holdService.enforceBookingRateLimit(input.eventId, user.id);
  if (!rateLimitPassed) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: "Too many booking requests. Please pause for a moment and try again.",
    });
  }
  // Prevent overlapping reserve, update, release, and checkout requests for this fan and event.
  const lockToken = await holdService.setFanActionLockIfAbsent(input.eventId, user.id);
  if (lockToken === null) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "Another booking action is already in progress. Please wait a moment.",
    });
  }
  try {
    const heldSeats = await holdService.findTicketsHeldByOtherUser(
      input.eventId,
      input.seatIds,
      user.id,
    );
    if (heldSeats.length > 0) {
      if (!hasTicketsToContinue(input, heldSeats)) {
        throwUnavailableSelectionConflict(input);
      }
      return { status: "confirmation_required", heldSeats };
    }

    // Validate published event & regional cell ownership.
    const event = await bookingService.loadPublishedEventForBooking(input.eventId);
    if (!event) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Event is not available" });
    }

    try {
      const result = await bookingService.createTicketHold(input, event, user.id);
      if (result.ok) return { status: "reserved", reservation: result.reservation };

      switch (result.reason) {
        case "ticket_quota_exceeded":
          throw new TRPCError({ code: "BAD_REQUEST", message: result.message });
        case "ga_unavailable":
          throw new TRPCError({
            code: "CONFLICT",
            message: "There are not enough General Admission tickets available",
          });
        case "seat_unavailable":
          throw new TRPCError({
            code: "CONFLICT",
            message: bookingService.formatConflictMessage(
              "One or more selected seats are unavailable",
              result.suggestedSeats,
            ),
          });
        case "hold_in_use":
          throw new TRPCError({
            code: "CONFLICT",
            message: "This ticket hold is already in use",
          });
        case "reservation_closed":
          throw new TRPCError({
            code: "CONFLICT",
            message: "This reservation has already been completed or released",
          });
      }
    } catch (error) {
      if (error instanceof HoldConflictError) {
        const heldSeats = await holdService.findTicketsHeldByOtherUser(
          event.id,
          input.seatIds,
          user.id,
        );
        if (heldSeats.length > 0) {
          if (!hasTicketsToContinue(input, heldSeats)) {
            throwUnavailableSelectionConflict(input);
          }
          return { status: "confirmation_required", heldSeats };
        }
        const alternatives = await holdService.findNearestAvailableSeats(event.id, input.seatIds);
        throw new TRPCError({
          code: "CONFLICT",
          message: bookingService.formatConflictMessage(
            "That seat was just taken by another fan",
            alternatives,
          ),
        });
      }
      if (error instanceof ActiveHoldExistsError) {
        throw new TRPCError({ code: "CONFLICT", message: error.message });
      }
      throw error;
    }
  } finally {
    await holdService.releaseFanActionLock(input.eventId, user.id, lockToken);
  }
}

/**
 * ============================================================================
 * UPDATE SEAT HOLD FLOW (Replaces legacy `sync`)
 * ============================================================================
 * Updates an active Redis hold when the fan adds/removes seats or adjusts GA
 * quantity via `onClick` handlers. Uses monotonic client revisions inside the
 * atomic Redis Lua script so out-of-order network responses never overwrite newer picks.
 */
export async function updateSeatHold(
  input: UpdateSeatHoldInput,
  user: WebUser,
): Promise<UpdateHoldResult> {
  // [Layer 3] Rate-limit booking requests per fan & event in Redis.
  const rateLimitPassed = await holdService.enforceBookingRateLimit(input.eventId, user.id);
  if (!rateLimitPassed) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: "Too many booking requests. Please pause for a moment and try again.",
    });
  }

  // Prevent overlapping reserve, update, release, and checkout requests for this fan and event.
  const lockToken = await holdService.setFanActionLockIfAbsent(input.eventId, user.id);
  if (lockToken === null) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "Another booking action is already in progress. Please wait a moment.",
    });
  }
  try {
    // Ensure the hold exists, belongs to this fan, and has not expired (expiry is data).
    const current = await holdService.getHold(input.eventId, input.holdId);
    if (!current || current.userId !== user.id) {
      return { status: HoldUpdateStatus.Conflict, reservation: null };
    }
    if (current.status !== HoldStatus.Held || current.expiresAtMs <= Date.now()) {
      if (current.status === HoldStatus.Held) {
        await bookingService.releasePendingDbBooking(input.eventId, user.id);
        await holdService.releaseHold(current, HoldStatus.Available);
      }
      return { status: HoldUpdateStatus.Conflict, reservation: null };
    }

    const heldSeats = await holdService.findTicketsHeldByOtherUser(
      input.eventId,
      input.seatIds,
      user.id,
    );
    if (heldSeats.length > 0) {
      return {
        status: HoldUpdateStatus.Conflict,
        reservation: bookingService.toReservationResult(current),
        heldSeats,
      };
    }

    // Validate published event & regional cell ownership.
    const event = await bookingService.loadPublishedEventForBooking(input.eventId);
    if (!event) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Event is not available" });
    }

    const requestedCount = input.seatIds.length + input.gaQuantity;
    const quota = await bookingService.checkFanTicketQuota(event, user.id, requestedCount);
    if (!quota.allowed) {
      throw new TRPCError({ code: "BAD_REQUEST", message: quota.message });
    }

    // Free any DB `HELD` booking from an earlier declined payment attempt before modifying the hold.
    await bookingService.releasePendingDbBooking(event.id, user.id);

    const priced = await bookingService.resolveAndPriceTickets(
      event.id,
      input.seatIds,
      input.gaQuantity,
      current,
    );
    if (!priced.ok) {
      const suggestedSeats =
        priced.reason === "seat_unavailable"
          ? await holdService.findNearestAvailableSeats(event.id, input.seatIds)
          : [];
      return {
        status: HoldUpdateStatus.Conflict,
        reservation: bookingService.toReservationResult(current),
        suggestedSeats,
      };
    }

    const nextHold: Hold = {
      id: input.holdId,
      eventId: event.id,
      userId: user.id,
      ticketIds: priced.ticketIds,
      items: priced.items,
      expiresAtMs: current.expiresAtMs,
      idempotencyKey: input.holdId,
      revision: input.revision,
      status: HoldStatus.Held,
    };

    // [Layer 6] Atomic Redis Lua check: validates monotonic revision, ownership, and
    // availability of newly added tickets before swapping ticket keys and broadcasting deltas.
    const updated = await holdService.updateTicketHold(nextHold, priced.ticketIds);
    if (updated.status !== ResourceSynchronizationStatus.Updated) {
      const heldSeats = await holdService.findTicketsHeldByOtherUser(
        event.id,
        input.seatIds,
        user.id,
      );
      if (heldSeats.length > 0) {
        return {
          status: HoldUpdateStatus.Conflict,
          reservation:
            updated.hold?.status === HoldStatus.Held
              ? bookingService.toReservationResult(updated.hold)
              : bookingService.toReservationResult(current),
          heldSeats,
        };
      }

      const suggestedSeats = await holdService.findNearestAvailableSeats(event.id, input.seatIds);
      return {
        status: HoldUpdateStatus.Conflict,
        reservation:
          updated.hold?.status === HoldStatus.Held
            ? bookingService.toReservationResult(updated.hold)
            : null,
        suggestedSeats,
      };
    }

    return {
      status: HoldUpdateStatus.Updated,
      reservation:
        updated.hold?.status === HoldStatus.Held
          ? bookingService.toReservationResult(updated.hold)
          : null,
    };
  } finally {
    await holdService.releaseFanActionLock(input.eventId, user.id, lockToken);
  }
}

/**
 * ============================================================================
 * RELEASE HOLD FLOW (api-gateway §4)
 * ============================================================================
 * Explicitly frees an active hold when the fan clears their selection, removes
 * their last ticket, or signs out. Frees any pending DB `HELD` booking first,
 * then releases the Redis hold and broadcasts "available" to watching screens.
 */
export async function releaseHold(
  input: ReleaseHoldInput,
  user: WebUser,
): Promise<{ released: boolean }> {
  // Prevent overlapping reserve, update, release, and checkout requests for this fan and event.
  const lockToken = await holdService.setFanActionLockIfAbsent(input.eventId, user.id);
  if (lockToken === null) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "Another booking action is already in progress. Please wait a moment.",
    });
  }
  try {
    const hold = await holdService.getHold(input.eventId, input.holdId);
    if (hold && hold.userId !== user.id) {
      return { released: false };
    }
    if (hold?.status === HoldStatus.Held) {
      await bookingService.releasePendingDbBooking(input.eventId, user.id);
      await holdService.releaseHold(hold, HoldStatus.Available);
      return { released: true };
    }
    return { released: false };
  } finally {
    await holdService.releaseFanActionLock(input.eventId, user.id, lockToken);
  }
}
