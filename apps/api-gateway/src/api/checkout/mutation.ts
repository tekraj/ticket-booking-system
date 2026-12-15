import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { bookingItems, bookings, payments, primary, seatHistory } from "@dhoomdhaam/db";
import {
  BookingStatus,
  CheckoutOutcome,
  type CheckoutInput,
  HoldStatus,
  MAX_PAYMENT_ATTEMPTS,
  PaymentStatus,
  SeatHistoryAction,
  TicketStatus,
} from "@dhoomdhaam/types";
import type { CheckoutResult } from "@api-gateway/types/booking";
import type { WebUser } from "@api-gateway/types/web-user";
import { HoldService } from "@api-gateway/services/holds";
import { BookingService } from "@api-gateway/services/booking";
import {
  findActiveHeldBooking,
  findCheckoutPaymentByIdempotencyKey,
  findExistingCheckout,
  lockAvailableHeldTickets,
  lockBookingHeldTickets,
} from "@api-gateway/api/checkout/queries";

const holdService = new HoldService();
const bookingService = new BookingService(holdService);

function isPgUniqueViolation(error: Error | object | null | undefined): boolean {
  if (!error || typeof error !== "object") return false;
  if ("code" in error && error.code === "23505") return true;
  if ("cause" in error && error.cause && typeof error.cause === "object") {
    return "code" in error.cause && error.cause.code === "23505";
  }
  return false;
}

/**
 * ============================================================================
 * PAY & CONFIRM FLOW (Preventing Double-Booking)
 * ============================================================================
 * Transitions a Redis-held cart into a durable Aurora PostgreSQL sale:
 *
 * Double-booking & reliability layers enforced here:
 * - Layer 3: Rate limit per fan & event.
 * - Layer 5: Short per-fan, per-event lock ("one action at a time").
 * - Layer 4: Idempotency key checked before and inside the DB transaction.
 * - Layer 7: Conditional `SELECT ... FOR UPDATE` claim in Aurora writer
 *            (stops double-sells even if a Redis failover dropped a hold).
 * - Layer 8: Unique DB constraints (`payments_idempotency_key_uq`,
 *            `bookings_one_held_per_fan_uq`, `payments_one_success_uq`).
 * - 3-attempt rule (payment-service §3):
 *   Attempts 1 & 2 on decline keep the booking `HELD` so the fan can retry;
 *   the 3rd decline frees the seats in the same transaction and broadcasts "freed".
 */
export async function checkout(input: CheckoutInput, user: WebUser): Promise<CheckoutResult> {
  const paymentIdempotencyKey = input.idempotencyKey ?? input.holdId;
  // [Layer 3] Rate-limit checkout requests per fan & event.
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
    // [Layer 4] Return persisted outcome for completed idempotent retries without re-charging.
    const existing = await findExistingCheckout(paymentIdempotencyKey);
    if (existing) {
      if (existing.eventId !== input.eventId || existing.userId !== user.id) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Ticket hold not found" });
      }
      const hold = await holdService.getHold(input.eventId, input.holdId);
      if (
        hold &&
        (existing.result.status === PaymentStatus.Succeeded || existing.result.seatsReleased)
      ) {
        await holdService.releaseHold(
          hold,
          existing.result.status === PaymentStatus.Succeeded
            ? HoldStatus.Sold
            : HoldStatus.Available,
        );
      }
      return existing.result;
    }

    // Validate the temporary hold in Cell Redis before opening a DB write transaction.
    const hold = await holdService.getHold(input.eventId, input.holdId);
    if (!hold || hold.status !== HoldStatus.Held || hold.expiresAtMs <= Date.now()) {
      throw new TRPCError({ code: "CONFLICT", message: "Your ticket hold has expired" });
    }
    if (hold.userId !== user.id) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Ticket hold not found" });
    }

    const amountCents = hold.items.reduce((amount, item) => amount + item.priceCents, 0);
    const now = new Date();
    const isApproved = input.outcome === CheckoutOutcome.Approve;
    const paymentStatus = isApproved ? PaymentStatus.Succeeded : PaymentStatus.Failed;

    let result: CheckoutResult;
    try {
      result = await primary.transaction(async (tx): Promise<CheckoutResult> => {
        // [Layer 4] Recheck idempotency key inside transaction to guard against concurrent retries.
        const prior = await findCheckoutPaymentByIdempotencyKey(tx, paymentIdempotencyKey);
        if (prior) {
          if (prior.eventId !== input.eventId || prior.userId !== user.id) {
            throw new TRPCError({ code: "NOT_FOUND", message: "Ticket hold not found" });
          }
          if (prior.status !== PaymentStatus.Succeeded && prior.status !== PaymentStatus.Failed) {
            throw new TRPCError({ code: "CONFLICT", message: "Checkout is still in progress" });
          }
          return {
            reference: prior.reference,
            status: prior.status,
            amountCents: prior.amountCents,
            attemptsRemaining:
              prior.status === PaymentStatus.Succeeded
                ? 0
                : Math.max(0, MAX_PAYMENT_ATTEMPTS - prior.attemptNumber),
            seatsReleased:
              prior.status === PaymentStatus.Failed &&
              prior.bookingStatus === BookingStatus.Released,
          };
        }

        const existingHeldBooking = await findActiveHeldBooking(tx, input.eventId, user.id);
        const attemptNumber = (existingHeldBooking?.attemptCount ?? 0) + 1;
        if (attemptNumber > MAX_PAYMENT_ATTEMPTS) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "Maximum payment attempts reached for this hold",
          });
        }

        // [Layer 7] Conditional `FOR UPDATE` claim in Aurora writer:
        // Attempt 1 claims `AVAILABLE` tickets; attempts 2–3 lock tickets already `HELD` by this booking.
        const allTicketsLocked = existingHeldBooking
          ? await lockBookingHeldTickets(tx, input.eventId, existingHeldBooking.id, hold.ticketIds)
          : await lockAvailableHeldTickets(tx, input.eventId, hold.ticketIds);

        if (!allTicketsLocked) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "One or more tickets have already been sold or changed",
          });
        }

        const shouldReleaseOnFinalFailure = !isApproved && attemptNumber >= MAX_PAYMENT_ATTEMPTS;
        const reference =
          existingHeldBooking?.reference ?? `DHM-${randomBytes(6).toString("hex").toUpperCase()}`;

        let bookingId: string;
        if (existingHeldBooking) {
          bookingId = existingHeldBooking.id;
        } else {
          const [createdBooking] = await tx
            .insert(bookings)
            .values({
              reference,
              eventId: input.eventId,
              userId: user.id,
              buyerName: user.name,
              buyerEmail: user.email,
              status: isApproved
                ? BookingStatus.Confirmed
                : shouldReleaseOnFinalFailure
                  ? BookingStatus.Released
                  : BookingStatus.Held,
              ticketCount: hold.ticketIds.length,
              amountCents,
              expiresAt: new Date(hold.expiresAtMs),
              closedAt: isApproved || shouldReleaseOnFinalFailure ? now : null,
            })
            .returning({ id: bookings.id });
          if (!createdBooking) throw new Error("Unable to create the booking record");
          bookingId = createdBooking.id;
        }

        const [payment] = await tx
          .insert(payments)
          .values({
            bookingId,
            eventId: input.eventId,
            userId: user.id,
            attemptNumber,
            idempotencyKey: paymentIdempotencyKey,
            status: paymentStatus,
            provider: "SIMULATOR",
            amountCents,
            failureReason: isApproved ? null : "SIMULATED_DECLINE",
            completedAt: now,
          })
          .returning({ id: payments.id });
        if (!payment) throw new Error("Unable to create the payment record");

        if (isApproved) {
          const soldTicketIds = await bookingService.markHeldTicketsSold(
            tx,
            input.eventId,
            hold.ticketIds,
            bookingId,
            existingHeldBooking ? TicketStatus.Held : TicketStatus.Available,
          );
          if (!soldTicketIds) {
            throw new TRPCError({
              code: "CONFLICT",
              message: "One or more tickets could not be confirmed",
            });
          }
          await tx.insert(bookingItems).values(
            hold.items.map((item) => ({
              bookingId,
              ticketId: item.ticketId,
              tierId: item.tierId,
              priceCents: item.priceCents,
            })),
          );
          await tx
            .update(bookings)
            .set({
              status: BookingStatus.Confirmed,
              activePaymentId: payment.id,
              closedAt: now,
            })
            .where(eq(bookings.id, bookingId));
          await tx.insert(seatHistory).values(
            soldTicketIds.map((ticketId) => ({
              eventId: input.eventId,
              ticketId,
              action: SeatHistoryAction.Confirmed,
              actor: "web-user-checkout",
              paymentId: payment.id,
            })),
          );
        } else if (shouldReleaseOnFinalFailure) {
          const freedTicketIds = existingHeldBooking
            ? await bookingService.releaseBookingTickets(tx, input.eventId, bookingId)
            : hold.ticketIds;
          await tx
            .update(bookings)
            .set({
              status: BookingStatus.Released,
              activePaymentId: payment.id,
              closedAt: now,
            })
            .where(eq(bookings.id, bookingId));
          if (freedTicketIds.length > 0) {
            await tx.insert(seatHistory).values(
              freedTicketIds.map((ticketId) => ({
                eventId: input.eventId,
                ticketId,
                action: SeatHistoryAction.Released,
                actor: "web-user-checkout-max-attempts",
                paymentId: payment.id,
              })),
            );
          }
        } else {
          // Attempts 1–2 failed: claim tickets as `HELD` in Postgres and retain the booking `HELD`
          // so the fan can retry payment while their hold remains active.
          if (!existingHeldBooking) {
            const heldTicketIds = await bookingService.claimHeldTickets(
              tx,
              input.eventId,
              hold.ticketIds,
              bookingId,
            );
            if (!heldTicketIds) {
              throw new TRPCError({
                code: "CONFLICT",
                message: "One or more tickets are no longer available",
              });
            }
            await tx.insert(seatHistory).values(
              heldTicketIds.map((ticketId) => ({
                eventId: input.eventId,
                ticketId,
                action: SeatHistoryAction.Held,
                actor: "web-user-checkout",
                paymentId: payment.id,
              })),
            );
          }
          await tx
            .update(bookings)
            .set({ activePaymentId: payment.id })
            .where(eq(bookings.id, bookingId));
        }

        return {
          reference,
          status: paymentStatus,
          amountCents,
          attemptsRemaining: isApproved ? 0 : Math.max(0, MAX_PAYMENT_ATTEMPTS - attemptNumber),
          seatsReleased: shouldReleaseOnFinalFailure,
        };
      });
    } catch (error) {
      // [Layer 8] Map unique constraint races cleanly to idempotent result or HTTP 409 Conflict.
      if (error instanceof Error && isPgUniqueViolation(error)) {
        const raced = await findExistingCheckout(paymentIdempotencyKey);
        if (raced && raced.eventId === input.eventId && raced.userId === user.id) {
          return raced.result;
        }
        throw new TRPCError({
          code: "CONFLICT",
          message: "Another checkout request conflicted with this hold. Please try again.",
        });
      }
      throw error;
    }

    // Post-commit Redis finalization: mark sold or free seats (only after approval or 3rd failure).
    if (result.status === PaymentStatus.Succeeded) {
      await holdService.releaseHold(hold, HoldStatus.Sold);
    } else if (result.seatsReleased) {
      await holdService.releaseHold(hold, HoldStatus.Available);
    }

    return result;
  } finally {
    await holdService.releaseFanActionLock(input.eventId, user.id, lockToken);
  }
}
