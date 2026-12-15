import { and, eq, isNull } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { events, primary } from "@dhoomdhaam/db";
import { EventStatus } from "@dhoomdhaam/types";
import { createEventConnectionToken } from "@api-gateway/realtime";

export async function getConnectionToken(eventId: string, userId: string) {
  const event = await primary.query.events.findFirst({
    columns: { id: true },
    where: and(
      eq(events.id, eventId),
      eq(events.status, EventStatus.Published),
      isNull(events.deletedAt),
    ),
  });
  if (!event) throw new TRPCError({ code: "NOT_FOUND", message: "Published event was not found" });
  return createEventConnectionToken(event.id, userId);
}
