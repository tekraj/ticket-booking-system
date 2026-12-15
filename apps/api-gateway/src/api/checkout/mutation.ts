import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { bookingItems, bookings, payments, primary, seatHistory } from "@dhoomdhaam/db";
import {
  BookingStatus,
  CheckoutOutcome,
  type CheckoutInput,
  HoldStatus,
  PaymentStatus,
  SeatHistoryAction,
} from "@dhoomdhaam/types";
import type { CheckoutResult } from "@api-gateway/types/booking";
import type { WebUser } from "@api-gateway/types/web-user";
import { HoldService } from "@api-gateway/services/holds";
import { BookingService } from "@api-gateway/services/booking";
import {
  findCheckoutPaymentByIdempotencyKey,
  findExistingCheckout,
  lockAvailableHeldTickets,
} from "@api-gateway/api/checkout/queries";

const holdService = new HoldService();
const bookingService = new BookingService();

/**
 * Finalize checkout idempotently: lock and verify the
 *  full ticket set in the database, persist the
 * booking/payment outcome in one transaction,
 *  then reflect the committed result in Redis.
 */
export async function checkout(input: CheckoutInput, user: WebUser): Promise<CheckoutResult> {
  // Return the persisted result for completed retries, avoiding a second booking or payment.
  const existing = await findExistingCheckout(input.holdId);
  if (existing) {
    if (existing.eventId !== input.eventId || existing.userId !== user.id) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Ticket hold not found" });
    }
    // Redis controls the temporary reservation;
    // reject absent, expired, finalized, or foreign holds
    // before beginning database work.
    const hold = await holdService.getHold(input.eventId, input.holdId);
    if (hold)
      await holdService.releaseHold(
        hold,
        existing.result.status === PaymentStatus.Succeeded ? HoldStatus.Sold : HoldStatus.Available,
      );
    return existing.result;
  }

  const hold = await holdService.getHold(input.eventId, input.holdId);
  if (!hold || hold.status !== HoldStatus.Held || hold.expiresAtMs <= Date.now()) {
    throw new TRPCError({ code: "CONFLICT", message: "Your ticket hold has expired" });
  }
  if (hold.userId !== user.id) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Ticket hold not found" });
  }

  const amountCents = hold.items.reduce((amount, item) => amount + item.priceCents, 0);
  const reference = `DHM-${randomBytes(6).toString("hex").toUpperCase()}`;
  const now = new Date();
  const paymentStatus =
    input.outcome === CheckoutOutcome.Approve ? PaymentStatus.Succeeded : PaymentStatus.Failed;

  // Keep the booking, ticket sale, payment,
  // and seat history in one writer transaction so a
  // partial checkout cannot leave tickets sold without
  //  the matching payment records (or vice versa).
  const result = await primary.transaction(async (tx): Promise<CheckoutResult> => {
    // Recheck the idempotency key in the transaction:
    //  another request may have completed after the
    // lookup above. The unique key also prevents
    // concurrent retries from creating duplicate payments.
    const prior = await findCheckoutPaymentByIdempotencyKey(tx, input.holdId);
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
      };
    }

    // Redis can lose a hold during failover,
    // so PostgreSQL is the final authority: lock only rows still marked available.
    //  Concurrent checkouts for the same ticket must wait
    //  and recheck.
    const allTicketsAvailable = await lockAvailableHeldTickets(tx, input.eventId, hold.ticketIds);
    // Never partially book a hold. If another retry won while
    //  this transaction waited, return its
    // completed result; otherwise report that at least one
    //  ticket is no longer available.
    if (!allTicketsAvailable) {
      const raced = await findCheckoutPaymentByIdempotencyKey(tx, input.holdId);
      if (
        raced?.eventId === input.eventId &&
        raced.userId === user.id &&
        (raced.status === PaymentStatus.Succeeded || raced.status === PaymentStatus.Failed)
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
        status:
          input.outcome === CheckoutOutcome.Approve
            ? BookingStatus.Confirmed
            : BookingStatus.Released,
        ticketCount: hold.ticketIds.length,
        amountCents,
        expiresAt: new Date(hold.expiresAtMs),
        closedAt: now,
      })
      .returning({ id: bookings.id });
    if (!booking) throw new Error("Unable to create the booking record");

    // A declined simulated payment records the attempt
    //  and releases the hold, but does not sell
    // tickets. On approval, sell the complete set
    // and persist its booking items in this transaction.
    let soldTicketIds: string[] = [];
    if (input.outcome === CheckoutOutcome.Approve) {
      soldTicketIds = await bookingService.markHeldTicketsSold(
        tx,
        input.eventId,
        hold.ticketIds,
        booking.id,
      );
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
        failureReason: input.outcome === CheckoutOutcome.Decline ? "SIMULATED_DECLINE" : null,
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
          action: SeatHistoryAction.Confirmed,
          actor: "web-user-checkout",
          paymentId: payment.id,
        })),
      );
    }

    return { reference, status: paymentStatus, amountCents };
  });

  // The committed database outcome determines whether Redis keeps
  //  the tickets sold or frees them.
  await holdService.releaseHold(
    hold,
    input.outcome === CheckoutOutcome.Approve ? HoldStatus.Sold : HoldStatus.Available,
  );
  return result;
}
