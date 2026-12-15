import { publishEvent } from "@dhoomdhaam/event-manager";
import {
  HOLD_RECORD_RETENTION_MS,
  HOLD_EXPIRY_EVENT,
  holdSchema,
  type Hold,
  type HoldExpiryEvent,
  type JsonValue,
} from "@dhoomdhaam/types";
import { publishSeatChange } from "@api-gateway/realtime";
import {
  expiryKey,
  holdCache,
  holdKey,
  idempotencyKey,
  holdRevisionKey,
  ticketHoldKey,
  HoldConflictError,
} from "@api-gateway/utils/hold-utils";

export function readHold(raw: string): Hold {
  let value: JsonValue;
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

export async function getHold(eventId: string, holdId: string): Promise<Hold | undefined> {
  const raw = await holdCache.getRaw(holdKey(eventId, holdId));
  return raw === null ? undefined : readHold(raw);
}

async function scheduleHoldExpiry(hold: Hold): Promise<void> {
  const event: HoldExpiryEvent = {
    eventId: hold.eventId,
    holdId: hold.id,
    expiresAtMs: hold.expiresAtMs,
  };
  await publishEvent(
    HOLD_EXPIRY_EVENT,
    event,
    hold.expiresAtMs,
    `${hold.id}:${hold.expiresAtMs.toString()}`,
  );
}

export async function claimTicketHold(hold: Hold): Promise<Hold> {
  const ticketKeys = hold.ticketIds.map((id) => ticketHoldKey(hold.eventId, id));
  const ttlMs = hold.expiresAtMs - Date.now();
  if (ttlMs <= 0) throw new Error("Cannot reserve tickets with an expired hold");

  await scheduleHoldExpiry(hold);

  const result = await holdCache.reserveResources({
    recordKey: holdKey(hold.eventId, hold.id),
    expiryKey: expiryKey(hold.eventId),
    idempotencyKey: idempotencyKey(hold.eventId, hold.idempotencyKey),
    resourceKeys: ticketKeys,
    reservationId: hold.id,
    recordValue: JSON.stringify(hold),
    expiresAtMs: hold.expiresAtMs,
    recordRetentionMs: HOLD_RECORD_RETENTION_MS,
    resourceTtlMs: ttlMs,
  });
  if (result.status === "conflict") throw new HoldConflictError();

  const saved = await getHold(hold.eventId, result.reservationId);
  if (!saved) throw new Error("Ticket reservation was not persisted");
  if (saved.status === "held") {
    await publishSeatChange(saved.eventId, saved.ticketIds, "held", saved.expiresAtMs);
  }
  return saved;
}

export async function synchronizeTicketHold(
  hold: Hold,
  desiredTicketIds: string[],
): Promise<{
  status: "updated" | "stale" | "conflict";
  hold: Hold | undefined;
}> {
  const current = await getHold(hold.eventId, hold.id);
  if (current && current.status !== "held" && desiredTicketIds.length > 0) {
    return { status: "conflict", hold: current };
  }
  if (current && current.expiresAtMs <= Date.now() && desiredTicketIds.length > 0) {
    return { status: "conflict", hold: current };
  }
  if (desiredTicketIds.length > 0) {
    await scheduleHoldExpiry(hold);
  }
  if (!current && desiredTicketIds.length === 0) {
    const result = await holdCache.synchronizeResources({
      recordKey: holdKey(hold.eventId, hold.id),
      expiryKey: expiryKey(hold.eventId),
      revisionKey: holdRevisionKey(hold.eventId, hold.id),
      resourceKeyPrefix: ticketHoldKey(hold.eventId, ""),
      resourceKeys: [],
      resourceIds: [],
      reservationId: hold.id,
      recordValue: "",
      expiresAtMs: hold.expiresAtMs,
      revision: hold.revision,
      recordRetentionMs: HOLD_RECORD_RETENTION_MS,
      resourceTtlMs: 1,
    });
    return { status: result.status, hold: undefined };
  }

  const record =
    desiredTicketIds.length === 0 && current
      ? {
          ...current,
          revision: hold.revision,
          status: "available" as const,
          ticketIds: [],
          items: [],
        }
      : hold;
  const result = await holdCache.synchronizeResources({
    recordKey: holdKey(hold.eventId, hold.id),
    expiryKey: expiryKey(hold.eventId),
    revisionKey: holdRevisionKey(hold.eventId, hold.id),
    resourceKeyPrefix: ticketHoldKey(hold.eventId, ""),
    resourceKeys: desiredTicketIds.map((id) => ticketHoldKey(hold.eventId, id)),
    resourceIds: desiredTicketIds,
    reservationId: hold.id,
    recordValue: JSON.stringify(record),
    expiresAtMs: record.expiresAtMs,
    revision: hold.revision,
    recordRetentionMs: HOLD_RECORD_RETENTION_MS,
    resourceTtlMs: Math.max(1, record.expiresAtMs - Date.now()),
  });
  if (result.status !== "updated") {
    return { status: result.status, hold: await getHold(hold.eventId, hold.id) };
  }

  if (result.addedResourceIds.length > 0) {
    await publishSeatChange(hold.eventId, result.addedResourceIds, "held", record.expiresAtMs);
  }
  if (result.removedResourceIds.length > 0) {
    await publishSeatChange(hold.eventId, result.removedResourceIds, "available");
  }
  return { status: "updated", hold: record };
}

export async function releaseHold(hold: Hold, status: "sold" | "available"): Promise<void> {
  const changedTicketIds = await holdCache.finalizeReservation({
    recordKey: holdKey(hold.eventId, hold.id),
    expiryKey: expiryKey(hold.eventId),
    resourceKeys: hold.ticketIds.map((id) => ticketHoldKey(hold.eventId, id)),
    resourceIds: hold.ticketIds,
    reservationId: hold.id,
    status,
    recordValue: JSON.stringify({ ...hold, status }),
    recordRetentionMs: HOLD_RECORD_RETENTION_MS,
  });
  if (changedTicketIds.length > 0) {
    await publishSeatChange(
      hold.eventId,
      changedTicketIds,
      status === "sold" ? "sold" : "available",
    );
  }
}

export async function getTicketHoldStates(
  eventId: string,
  ticketIds: string[],
): Promise<(string | null)[]> {
  if (ticketIds.length === 0) return [];
  return holdCache.getMany(ticketIds.map((id) => ticketHoldKey(eventId, id)));
}
