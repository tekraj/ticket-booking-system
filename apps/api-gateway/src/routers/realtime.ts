import { eventIdInputSchema } from "@dhoomdhaam/types";
import { getConnectionToken } from "@api-gateway/api/realtime/queries";
import { router, webUserProcedure } from "@api-gateway/trpc";

export const realtimeRouter = router({
  connectionToken: webUserProcedure
    .input(eventIdInputSchema)
    .query(({ input, ctx }) => getConnectionToken(input.eventId, ctx.webUser.id)),
});
