import {
  CacheService,
  expiryKey,
  fanActiveHoldKey,
  holdExpiryEventSchema,
  holdKey,
  holdSchema,
  ticketHoldKey,
  type Hold,
} from "@dhoomdhaam/cache-manager";
import { closeScheduledEventPublisher, consumeScheduledEvents } from "@dhoomdhaam/event-manager";
import { publishRedisStreamEvent } from "@dhoomdhaam/event-manager/redis/stream-publisher";
import { HoldStatus, HOLD_EXPIRY_EVENT, HOLD_RECORD_RETENTION_MS } from "@dhoomdhaam/types";
import { env } from "@worker-service/env.js";

const holdCache = new CacheService<Hold>();

async function getHold(eventId: string, holdId: string): Promise<Hold | undefined> {
  const raw = await holdCache.getRaw(holdKey(eventId, holdId));
  if (raw === null) return undefined;

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (cause) {
    throw new Error("Stored ticket hold is not valid JSON", { cause });
  }
  const parsed = holdSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error("Stored ticket hold has an invalid shape", { cause: parsed.error });
  }
  return parsed.data;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

const worker = consumeScheduledEvents(async (event) => {
  if (event.eventName !== HOLD_EXPIRY_EVENT) {
    throw new Error(`No worker handler is registered for ${event.eventName}`);
  }
  const parsed = holdExpiryEventSchema.safeParse(event.payload);
  if (!parsed.success) {
    throw new Error("Ticket hold expiry event has an invalid payload", {
      cause: parsed.error,
    });
  }

  let hold = await getHold(parsed.data.eventId, parsed.data.holdId);
  if (!hold || hold.status !== HoldStatus.Held || hold.expiresAtMs !== parsed.data.expiresAtMs) {
    return;
  }

  const delayMs = hold.expiresAtMs - Date.now();
  if (delayMs > 0) await delay(delayMs);

  hold = await getHold(parsed.data.eventId, parsed.data.holdId);
  if (!hold || hold.status !== HoldStatus.Held || hold.expiresAtMs !== parsed.data.expiresAtMs) {
    return;
  }

  const changedTicketIds = await holdCache.finalizeReservation({
    recordKey: holdKey(hold.eventId, hold.id),
    expiryKey: expiryKey(hold.eventId),
    ...(hold.userId ? { activeHoldKey: fanActiveHoldKey(hold.eventId, hold.userId) } : {}),
    resourceKeys: hold.ticketIds.map((ticketId) => ticketHoldKey(hold.eventId, ticketId)),
    resourceIds: hold.ticketIds,
    reservationId: hold.id,
    status: HoldStatus.Available,
    recordValue: JSON.stringify({ ...hold, status: HoldStatus.Available }),
    recordRetentionMs: HOLD_RECORD_RETENTION_MS,
  });
  if (changedTicketIds.length > 0) {
    await publishRedisStreamEvent(env.CENTRIFUGO_STREAM, `seats:${hold.eventId}`, {
      eventId: hold.eventId,
      ticketIds: changedTicketIds,
      status: HoldStatus.Available,
    });
  }
});

function shutdown(signal: string): void {
  console.info(`worker-service received ${signal}; closing scheduled-event worker`);
  void Promise.all([worker.close(), closeScheduledEventPublisher()])
    .then(() => process.exit(0))
    .catch((error: unknown) => {
      console.error("worker-service failed to close cleanly", error);
      process.exit(1);
    });
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));

console.info("worker-service listening for scheduled events");
