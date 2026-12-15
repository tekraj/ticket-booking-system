import { randomBytes } from "node:crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import {
  bookingItems,
  bookings,
  eventTiers,
  events,
  payments,
  primary,
  seatHistory,
  tickets,
} from "@dhoomdhaam/db";
import {
  MAX_TICKETS_PER_EVENT,
  type CheckoutInput,
  type CheckoutResult,
  type ReleaseInput,
  type ReservationResult,
  type ReserveInput,
  type SyncHoldInput,
  type SyncHoldResult,
  type WebUser,
} from "@dhoomdhaam/types";
import { HoldConflictError } from "@api-gateway/utils/hold-utils";
import {
  claimTicketHold,
  getHold,
  getTicketHoldStates,
  releaseHold,
  synchronizeTicketHold,
} from "@api-gateway/services/holds";
import { findExistingCheckout } from "@api-gateway/api/booking/queries";

export async function reserveTickets(
  input: ReserveInput,
  user: WebUser,
): Promise<ReservationResult> {
  const event = await primary.query.events.findFirst({
    columns: { id: true, holdMinutes: true, maxTicketsPerFan: true },
    where: and(
      eq(events.id, input.eventId),
      eq(events.status, "PUBLISHED"),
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
              eq(tickets.status, "AVAILABLE"),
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

  let gaTicketIds: string[] = [];
  if (input.gaQuantity > 0) {
    const candidates = await primary
      .select({ id: tickets.id })
      .from(tickets)
      .innerJoin(eventTiers, eq(tickets.tierId, eventTiers.id))
      .where(
        and(
          eq(tickets.eventId, event.id),
          eq(eventTiers.name, "General Admission"),
          eq(tickets.status, "AVAILABLE"),
          isNull(tickets.seatId),
          isNull(tickets.deletedAt),
          isNull(eventTiers.deletedAt),
        ),
      )
      .limit(10_000);
    const states = await getTicketHoldStates(
      event.id,
      candidates.map((ticket) => ticket.id),
    );
    gaTicketIds = candidates
      .filter((_, index) => states[index] === null)
      .slice(0, input.gaQuantity)
      .map((ticket) => ticket.id);
    if (gaTicketIds.length !== input.gaQuantity) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "There are not enough General Admission tickets available",
      });
    }
  }

  const ticketIds = [...input.seatIds, ...gaTicketIds];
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
        eq(tickets.status, "AVAILABLE"),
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
    status: "held" as const,
  };
  try {
    const reserved = await claimTicketHold(hold);
    if (reserved.userId !== user.id) {
      throw new TRPCError({ code: "CONFLICT", message: "This ticket hold is already in use" });
    }
    if (reserved.status !== "held") {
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

function reservationResult(
  hold: NonNullable<Awaited<ReturnType<typeof getHold>>>,
): ReservationResult {
  return {
    holdId: hold.id,
    eventId: hold.eventId,
    ticketIds: hold.ticketIds,
    ticketCount: hold.ticketIds.length,
    amountCents: hold.items.reduce((amount, item) => amount + item.priceCents, 0),
    expiresAtMs: hold.expiresAtMs,
  };
}

export async function syncTicketSelection(
  input: SyncHoldInput,
  user: WebUser,
): Promise<SyncHoldResult> {
  const event = await primary.query.events.findFirst({
    columns: { id: true, holdMinutes: true, maxTicketsPerFan: true },
    where: and(
      eq(events.id, input.eventId),
      eq(events.status, "PUBLISHED"),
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

  const current = await getHold(event.id, input.holdId);
  if (current && current.userId !== user.id) {
    return { status: "conflict", reservation: null };
  }
  if (current && (current.status !== "held" || current.expiresAtMs <= Date.now())) {
    if (current.status === "held") await releaseHold(current, "available");
    return {
      status: "conflict",
      reservation: null,
    };
  }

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
              eq(tickets.status, "AVAILABLE"),
              isNull(tickets.deletedAt),
            ),
          );
  if (
    seatedTickets.length !== input.seatIds.length ||
    seatedTickets.some((ticket) => ticket.seatId === null)
  ) {
    return {
      status: "conflict",
      reservation: current ? reservationResult(current) : null,
    };
  }

  let gaTicketIds: string[] = [];
  if (input.gaQuantity > 0) {
    const candidates = await primary
      .select({ id: tickets.id })
      .from(tickets)
      .innerJoin(eventTiers, eq(tickets.tierId, eventTiers.id))
      .where(
        and(
          eq(tickets.eventId, event.id),
          eq(eventTiers.name, "General Admission"),
          eq(tickets.status, "AVAILABLE"),
          isNull(tickets.seatId),
          isNull(tickets.deletedAt),
          isNull(eventTiers.deletedAt),
        ),
      )
      .limit(10_000);
    const states = await getTicketHoldStates(
      event.id,
      candidates.map((ticket) => ticket.id),
    );
    const retained = candidates.filter(
      (ticket, index) =>
        current?.ticketIds.includes(ticket.id) === true && states[index] === input.holdId,
    );
    const unheld = candidates.filter((_, index) => states[index] === null);
    gaTicketIds = [...retained, ...unheld].slice(0, input.gaQuantity).map((ticket) => ticket.id);
    if (gaTicketIds.length !== input.gaQuantity) {
      return {
        status: "conflict",
        reservation: current ? reservationResult(current) : null,
      };
    }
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
              eq(tickets.status, "AVAILABLE"),
              isNull(tickets.deletedAt),
              isNull(eventTiers.deletedAt),
            ),
          );
  if (items.length !== ticketIds.length) {
    return {
      status: "conflict",
      reservation: current ? reservationResult(current) : null,
    };
  }

  const hold = {
    id: input.holdId,
    eventId: event.id,
    userId: user.id,
    ticketIds,
    items,
    expiresAtMs: current?.expiresAtMs ?? Date.now() + event.holdMinutes * 60_000,
    idempotencyKey: input.holdId,
    revision: input.revision,
    status: ticketIds.length > 0 ? ("held" as const) : ("available" as const),
  };
  const synchronized = await synchronizeTicketHold(hold, ticketIds);
  if (synchronized.status === "conflict") {
    return {
      status: "conflict",
      reservation:
        synchronized.hold?.status === "held" ? reservationResult(synchronized.hold) : null,
    };
  }
  return {
    status: "updated",
    reservation: synchronized.hold?.status === "held" ? reservationResult(synchronized.hold) : null,
  };
}

export async function releaseTickets(
  input: ReleaseInput,
  user: WebUser,
): Promise<{ released: boolean }> {
  const hold = await getHold(input.eventId, input.holdId);
  if (hold && hold.userId !== user.id) return { released: false };
  if (hold?.status === "held") await releaseHold(hold, "available");
  return { released: hold?.status === "held" };
}

export async function checkout(input: CheckoutInput, user: WebUser): Promise<CheckoutResult> {
  const existing = await findExistingCheckout(input.holdId);
  if (existing) {
    if (existing.eventId !== input.eventId || existing.userId !== user.id) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Ticket hold not found" });
    }
    const hold = await getHold(input.eventId, input.holdId);
    if (hold)
      await releaseHold(hold, existing.result.status === "SUCCEEDED" ? "sold" : "available");
    return existing.result;
  }

  const hold = await getHold(input.eventId, input.holdId);
  if (!hold || hold.status !== "held" || hold.expiresAtMs <= Date.now()) {
    throw new TRPCError({ code: "CONFLICT", message: "Your ticket hold has expired" });
  }
  if (hold.userId !== user.id) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Ticket hold not found" });
  }

  const amountCents = hold.items.reduce((amount, item) => amount + item.priceCents, 0);
  const reference = `DHM-${randomBytes(6).toString("hex").toUpperCase()}`;
  const now = new Date();
  const paymentStatus = input.outcome === "approve" ? "SUCCEEDED" : "FAILED";

  const result = await primary.transaction(async (tx): Promise<CheckoutResult> => {
    const [prior] = await tx
      .select({
        eventId: payments.eventId,
        userId: payments.userId,
        reference: bookings.reference,
        status: payments.status,
        amountCents: payments.amountCents,
      })
      .from(payments)
      .innerJoin(bookings, eq(payments.bookingId, bookings.id))
      .where(eq(payments.idempotencyKey, input.holdId))
      .limit(1);
    if (prior) {
      if (prior.eventId !== input.eventId || prior.userId !== user.id) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Ticket hold not found" });
      }
      if (prior.status !== "SUCCEEDED" && prior.status !== "FAILED") {
        throw new TRPCError({ code: "CONFLICT", message: "Checkout is still in progress" });
      }
      return {
        reference: prior.reference,
        status: prior.status,
        amountCents: prior.amountCents,
      };
    }

    const lockedTickets = await tx
      .select({ id: tickets.id })
      .from(tickets)
      .where(
        and(
          eq(tickets.eventId, input.eventId),
          inArray(tickets.id, hold.ticketIds),
          eq(tickets.status, "AVAILABLE"),
          isNull(tickets.deletedAt),
        ),
      )
      .for("update");
    if (lockedTickets.length !== hold.ticketIds.length) {
      const [raced] = await tx
        .select({
          eventId: payments.eventId,
          userId: payments.userId,
          reference: bookings.reference,
          status: payments.status,
          amountCents: payments.amountCents,
        })
        .from(payments)
        .innerJoin(bookings, eq(payments.bookingId, bookings.id))
        .where(eq(payments.idempotencyKey, input.holdId))
        .limit(1);
      if (
        raced?.eventId === input.eventId &&
        raced.userId === user.id &&
        (raced.status === "SUCCEEDED" || raced.status === "FAILED")
      ) {
        return {
          reference: raced.reference,
          status: raced.status,
          amountCents: raced.amountCents,
        };
      }
      throw new TRPCError({
        code: "CONFLICT",
        message: "One or more tickets have already been sold",
      });
    }

    const [booking] = await tx
      .insert(bookings)
      .values({
        reference,
        eventId: input.eventId,
        userId: user.id,
        buyerName: user.name,
        buyerEmail: user.email,
        status: input.outcome === "approve" ? "CONFIRMED" : "RELEASED",
        ticketCount: hold.ticketIds.length,
        amountCents,
        expiresAt: new Date(hold.expiresAtMs),
        closedAt: now,
      })
      .returning({ id: bookings.id });
    if (!booking) throw new Error("Unable to create the booking record");

    let soldTicketIds: string[] = [];
    if (input.outcome === "approve") {
      const soldTickets = await tx
        .update(tickets)
        .set({ status: "SOLD", bookingId: booking.id })
        .where(
          and(
            eq(tickets.eventId, input.eventId),
            inArray(tickets.id, hold.ticketIds),
            eq(tickets.status, "AVAILABLE"),
          ),
        )
        .returning({ id: tickets.id });
      if (soldTickets.length !== hold.ticketIds.length) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "One or more tickets could not be confirmed",
        });
      }
      soldTicketIds = soldTickets.map((ticket) => ticket.id);
      await tx.insert(bookingItems).values(
        hold.items.map((item) => ({
          bookingId: booking.id,
          ticketId: item.ticketId,
          tierId: item.tierId,
          priceCents: item.priceCents,
        })),
      );
    }

    const [payment] = await tx
      .insert(payments)
      .values({
        bookingId: booking.id,
        eventId: input.eventId,
        userId: user.id,
        attemptNumber: 1,
        idempotencyKey: input.holdId,
        status: paymentStatus,
        provider: "SIMULATOR",
        amountCents,
        failureReason: input.outcome === "decline" ? "SIMULATED_DECLINE" : null,
        completedAt: now,
      })
      .returning({ id: payments.id });
    if (!payment) throw new Error("Unable to create the payment record");

    await tx
      .update(bookings)
      .set({ activePaymentId: payment.id })
      .where(eq(bookings.id, booking.id));

    if (soldTicketIds.length > 0) {
      await tx.insert(seatHistory).values(
        soldTicketIds.map((ticketId) => ({
          eventId: input.eventId,
          ticketId,
          action: "CONFIRMED" as const,
          actor: "web-user-checkout",
          paymentId: payment.id,
        })),
      );
    }

    return { reference, status: paymentStatus, amountCents };
  });

  await releaseHold(hold, input.outcome === "approve" ? "sold" : "available");
  return result;
}
