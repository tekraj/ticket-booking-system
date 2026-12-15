import { listEventsInputSchema } from "@api-gateway/api/event/schemas";
import { eventIdInputSchema } from "@api-gateway/api/schemas";
import { getEventDetails, listEvents } from "@api-gateway/api/event/queries";
import { publicProcedure, router } from "@api-gateway/trpc";

export const catalogRouter = router({
  listEvents: publicProcedure.input(listEventsInputSchema).query(({ input }) => listEvents(input)),
  eventDetails: publicProcedure
    .input(eventIdInputSchema)
    .query(({ input }) => getEventDetails(input.eventId)),
});
