import {
  checkoutInputSchema,
  releaseHoldInputSchema,
  reserveSeatsInputSchema,
  updateSeatHoldInputSchema,
} from "@dhoomdhaam/types";
import { eventIdInputSchema } from "@api-gateway/api/schemas";
import { releaseHold, reserveSeats, updateSeatHold } from "@api-gateway/api/booking/mutations";
import { getActiveHoldForEvent, listUserTicketIds } from "@api-gateway/api/booking/queries";
import { checkout } from "@api-gateway/api/checkout/mutation";
import { router, webUserProcedure } from "@api-gateway/trpc";

/**
 * Public booking tRPC routes aligned with the README architecture:
 * - `reserveSeats`: checks Redis for seats held by others, then atomically holds the confirmed
 *   selection for 10 minutes
 * - `updateSeatHold`: updates seat/GA selection on an active hold with revision checks
 * - `releaseHold`: releases an active hold (DB first if needed, then Redis + WebSocket)
 * - `checkout`: conditionally claims seats in Aurora Postgres and confirms payment (up to 3 attempts)
 * - `activeHold` / `myTickets`: read-only queries for active holds and confirmed tickets
 */
export const bookingRouter = router({
  reserveSeats: webUserProcedure
    .input(reserveSeatsInputSchema)
    .mutation(({ input, ctx }) => reserveSeats(input, ctx.webUser)),
  updateSeatHold: webUserProcedure
    .input(updateSeatHoldInputSchema)
    .mutation(({ input, ctx }) => updateSeatHold(input, ctx.webUser)),
  releaseHold: webUserProcedure
    .input(releaseHoldInputSchema)
    .mutation(({ input, ctx }) => releaseHold(input, ctx.webUser)),
  checkout: webUserProcedure
    .input(checkoutInputSchema)
    .mutation(({ input, ctx }) => checkout(input, ctx.webUser)),
  activeHold: webUserProcedure
    .input(eventIdInputSchema)
    .query(({ input, ctx }) => getActiveHoldForEvent(input.eventId, ctx.webUser.id)),
  myTickets: webUserProcedure
    .input(eventIdInputSchema)
    .query(({ input, ctx }) => listUserTicketIds(input.eventId, ctx.webUser.id)),
});
