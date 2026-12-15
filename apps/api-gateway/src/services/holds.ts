import { publishEvent } from "@dhoomdhaam/event-manager";
import { holdSchema, type Hold, type HoldExpiryEvent } from "@dhoomdhaam/cache-manager";
import {
  HoldStatus,
  HOLD_RECORD_RETENTION_MS,
  HOLD_EXPIRY_EVENT,
  ResourceReservationStatus,
  ResourceSynchronizationStatus,
  TicketStatus,
} from "@dhoomdhaam/types";
import { and, eq, isNull } from "drizzle-orm";
import { eventTiers, primary, tickets } from "@dhoomdhaam/db";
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

export class HoldService {
  private readHold(raw: string): Hold {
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

  private async scheduleExpiry(hold: Hold): Promise<void> {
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

  async getHold(eventId: string, holdId: string): Promise<Hold | undefined> {
    const raw = await holdCache.getRaw(holdKey(eventId, holdId));
    return raw === null ? undefined : this.readHold(raw);
  }

  async getTicketHoldStates(eventId: string, ticketIds: string[]): Promise<(string | null)[]> {
    if (ticketIds.length === 0) return [];
    return holdCache.getMany(ticketIds.map((id) => ticketHoldKey(eventId, id)));
  }

  async selectGeneralAdmissionTicketIds(
    eventId: string,
    quantity: number,
    currentHold?: Hold,
  ): Promise<string[]> {
    if (quantity === 0) return [];

    const candidates = await primary
      .select({ id: tickets.id })
      .from(tickets)
      .innerJoin(eventTiers, eq(tickets.tierId, eventTiers.id))
      .where(
        and(
          eq(tickets.eventId, eventId),
          eq(eventTiers.name, "General Admission"),
          eq(tickets.status, TicketStatus.Available),
          isNull(tickets.seatId),
          isNull(tickets.deletedAt),
          isNull(eventTiers.deletedAt),
        ),
      )
      .limit(10_000);
    const states = await this.getTicketHoldStates(
      eventId,
      candidates.map((ticket) => ticket.id),
    );
    const retained = candidates.filter(
      (ticket, index) =>
        currentHold?.ticketIds.includes(ticket.id) === true && states[index] === currentHold.id,
    );
    const unheld = candidates.filter((_, index) => states[index] === null);
    return [...retained, ...unheld].slice(0, quantity).map((ticket) => ticket.id);
  }

  async claimTicketHold(hold: Hold): Promise<Hold> {
    const ticketKeys = hold.ticketIds.map((id) => ticketHoldKey(hold.eventId, id));
    const ttlMs = hold.expiresAtMs - Date.now();
    if (ttlMs <= 0) throw new Error("Cannot reserve tickets with an expired hold");

    await this.scheduleExpiry(hold);

    // Redis reserves the hold and all ticket keys atomically,
    // so concurrent fans cannot overlap.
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
    if (result.status === ResourceReservationStatus.Conflict) {
      throw new HoldConflictError();
    }

    const saved = await this.getHold(hold.eventId, result.reservationId);
    if (!saved) throw new Error("Ticket reservation was not persisted");
    if (saved.status === HoldStatus.Held) {
      await publishSeatChange(saved.eventId, saved.ticketIds, HoldStatus.Held, saved.expiresAtMs);
    }
    return saved;
  }

  async synchronizeTicketHold(
    hold: Hold,
    desiredTicketIds: string[],
  ): Promise<{
    status: ResourceSynchronizationStatus;
    hold: Hold | undefined;
  }> {
    const current = await this.getHold(hold.eventId, hold.id);
    if (current && current.status !== HoldStatus.Held && desiredTicketIds.length > 0) {
      return { status: ResourceSynchronizationStatus.Conflict, hold: current };
    }
    if (current && current.expiresAtMs <= Date.now() && desiredTicketIds.length > 0) {
      return { status: ResourceSynchronizationStatus.Conflict, hold: current };
    }
    if (desiredTicketIds.length > 0) {
      await this.scheduleExpiry(hold);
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
            status: HoldStatus.Available,
            ticketIds: [],
            items: [],
          }
        : hold;
    // Redis applies revisions and ownership checks in one
    // script before changing any ticket key.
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
    if (result.status !== ResourceSynchronizationStatus.Updated) {
      return { status: result.status, hold: await this.getHold(hold.eventId, hold.id) };
    }

    if (result.addedResourceIds.length > 0) {
      await publishSeatChange(
        hold.eventId,
        result.addedResourceIds,
        HoldStatus.Held,
        record.expiresAtMs,
      );
    }
    if (result.removedResourceIds.length > 0) {
      await publishSeatChange(hold.eventId, result.removedResourceIds, HoldStatus.Available);
    }
    return { status: ResourceSynchronizationStatus.Updated, hold: record };
  }

  async releaseHold(hold: Hold, status: HoldStatus): Promise<void> {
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
        status === HoldStatus.Sold ? HoldStatus.Sold : HoldStatus.Available,
      );
    }
  }
}
