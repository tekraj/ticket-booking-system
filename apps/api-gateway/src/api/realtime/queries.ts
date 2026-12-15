import { and, eq, isNull } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { db, events } from "@dhoomdhaam/db";
import { EventStatus } from "@dhoomdhaam/types";
import { createEventConnectionToken } from "@api-gateway/realtime";

/**
 * ============================================================================
 * LIVE SEAT UPDATES FLOW — WEBSOCKET CONNECTION TOKEN
 * ============================================================================
 * Confirms the event is published via the regional Read DB (`db`), then issues
 * a short-lived Centrifugo HS256 token scoped to `seats:{eventId}`.
 * Seat holds, sales, and releases stream from Cell Redis -> MSK -> Centrifugo
 * to keep every watching fan's seat map updated in ~100–350 ms.
 */
export async function getConnectionToken(eventId: string, userId: string) {
  const event = await db.query.events.findFirst({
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
