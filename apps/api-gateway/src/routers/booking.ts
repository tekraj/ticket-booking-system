import {
  checkoutInputSchema,
  releaseInputSchema,
  reserveInputSchema,
  syncHoldInputSchema,
} from "@dhoomdhaam/types";
import { eventIdInputSchema } from "@api-gateway/api/schemas";
import {
  releaseTickets,
  reserveTickets,
  syncTicketSelection,
} from "@api-gateway/api/booking/mutations";
import { listUserTicketIds } from "@api-gateway/api/booking/queries";
import { checkout } from "@api-gateway/api/checkout/mutation";
import { router, webUserProcedure } from "@api-gateway/trpc";

export const bookingRouter = router({
  reserve: webUserProcedure
    .input(reserveInputSchema)
    .mutation(({ input, ctx }) => reserveTickets(input, ctx.webUser)),
  sync: webUserProcedure
    .input(syncHoldInputSchema)
    .mutation(({ input, ctx }) => syncTicketSelection(input, ctx.webUser)),
  release: webUserProcedure
    .input(releaseInputSchema)
    .mutation(({ input, ctx }) => releaseTickets(input, ctx.webUser)),
  checkout: webUserProcedure
    .input(checkoutInputSchema)
    .mutation(({ input, ctx }) => checkout(input, ctx.webUser)),
  myTickets: webUserProcedure
    .input(eventIdInputSchema)
    .query(({ input, ctx }) => listUserTicketIds(input.eventId, ctx.webUser.id)),
});
