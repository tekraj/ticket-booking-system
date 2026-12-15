import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { db, eventTiers, seatMapSeats, tickets } from "@dhoomdhaam/db";
import { holdSchema, type Hold, type HoldExpiryEvent } from "@dhoomdhaam/cache-manager";
import { publishEvent } from "@dhoomdhaam/event-manager";
import {
  HOLD_EXPIRY_EVENT,
  HOLD_RECORD_RETENTION_MS,
  HoldStatus,
  ResourceReservationStatus,
  ResourceSynchronizationStatus,
  TicketStatus,
} from "@dhoomdhaam/types";
import { publishSeatChange } from "@api-gateway/realtime";
import type { HeldSeatInfo, SuggestedSeat } from "@api-gateway/types/booking";
import { tierId } from "@api-gateway/utils/event-utils";
import {
  ActiveHoldExistsError,
  HoldConflictError,
  bookingRateLimitKey,
  expiryKey,
  fanActionLockKey,
  fanActiveHoldKey,
  holdCache,
  holdKey,
  holdRevisionKey,
  idempotencyKey,
  ticketHoldKey,
} from "@api-gateway/utils/hold-utils";

const BOOKING_RATE_LIMIT_WINDOW_MS = 60_000;
const BOOKING_RATE_LIMIT_MAX_REQUESTS = 40;
const ACTION_LOCK_TTL_MS = 5_000;

/**
 * Coordinates temporary seat holds in the event's cell Redis:
 * - Rate limiting (Layer 3)
 * - One in-flight action per fan/event (Layer 5)
 * - Atomic multi-seat / GA pool holds & single active hold per fan (Layer 6)
 * - Hold-expiry timer scheduling and realtime seat-stream fan-out
 */
export class HoldService {
  private readHold(raw: string): Hold {
    let value: string | number | boolean | object | null;
    try {
      value = JSON.parse(raw) as string | number | boolean | object | null;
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

  /**
   * Layer 3: Per-fan, per-event rate limit in Redis to stop floods and bots
   * before touching seat-hold scripts or Aurora.
   */
  async enforceBookingRateLimit(eventId: string, userId: string): Promise<boolean> {
    const count = await holdCache.incrementRateLimit(
      bookingRateLimitKey(eventId, userId),
      BOOKING_RATE_LIMIT_WINDOW_MS,
    );
    return count <= BOOKING_RATE_LIMIT_MAX_REQUESTS;
  }

  /**
   * Sets a per-fan, per-event key only when absent, preventing overlapping booking actions such
   * as simultaneous clicks. The caller releases the returned token when the action completes so
   * a later action, such as checkout after reservation, can proceed.
   */
  async setFanActionLockIfAbsent(eventId: string, userId: string): Promise<string | null> {
    const lockKey = fanActionLockKey(eventId, userId);
    const lockToken = randomUUID();
    const wasSet = await holdCache.setIfAbsent(lockKey, lockToken, ACTION_LOCK_TTL_MS);
    return wasSet ? lockToken : null;
  }

  async releaseFanActionLock(eventId: string, userId: string, lockToken: string): Promise<void> {
    await holdCache
      .releaseLock(fanActionLockKey(eventId, userId), lockToken)
      .catch((error) => console.error("Failed to release fan action lock", error));
  }

  async getHold(eventId: string, holdId: string): Promise<Hold | undefined> {
    const raw = await holdCache.getRaw(holdKey(eventId, holdId));
    return raw === null ? undefined : this.readHold(raw);
  }

  /** Returns the fan's currently active (non-expired) hold for an event, if any. */
  async getActiveHoldForFan(eventId: string, userId: string): Promise<Hold | undefined> {
    const activeHoldId = await holdCache.getRaw(fanActiveHoldKey(eventId, userId));
    if (!activeHoldId) return undefined;
    const hold = await this.getHold(eventId, activeHoldId);
    if (!hold || hold.userId !== userId || hold.status !== HoldStatus.Held) {
      return undefined;
    }
    if (hold.expiresAtMs <= Date.now()) {
      await this.releaseHold(hold, HoldStatus.Available);
      return undefined;
    }
    return hold;
  }

  async getTicketHoldStates(eventId: string, ticketIds: string[]): Promise<(string | null)[]> {
    if (ticketIds.length === 0) return [];
    return holdCache.getMany(ticketIds.map((id) => ticketHoldKey(eventId, id)));
  }

  async findTicketsHeldByOtherUser(
    eventId: string,
    ticketIds: string[],
    userId: string,
  ): Promise<HeldSeatInfo[]> {
    if (ticketIds.length === 0) return [];

    const holdIds = await this.getTicketHoldStates(eventId, ticketIds);
    const uniqueHoldIds = [
      ...new Set(holdIds.filter((holdId): holdId is string => holdId !== null)),
    ];
    if (uniqueHoldIds.length === 0) return [];

    const holdValues = await holdCache.getMany(
      uniqueHoldIds.map((holdId) => holdKey(eventId, holdId)),
    );
    const holdsById = new Map<string, Hold | undefined>();
    for (const [index, holdId] of uniqueHoldIds.entries()) {
      const rawHold = holdValues[index];
      holdsById.set(holdId, rawHold ? this.readHold(rawHold) : undefined);
    }
    const unavailableSeats: HeldSeatInfo[] = [];
    const now = Date.now();

    for (const [index, holdId] of holdIds.entries()) {
      const ticketId = ticketIds[index];
      if (!ticketId || !holdId) continue;

      const hold = holdsById.get(holdId);
      if (hold?.status === HoldStatus.Held && hold.userId !== userId && hold.expiresAtMs > now) {
        unavailableSeats.push({ ticketId, expiresAtMs: hold.expiresAtMs });
      }
    }

    return unavailableSeats;
  }

  /**
   * Picks candidate GA tickets from the read DB and filters out any currently held in Redis.
   * Retained tickets belonging to `currentHold` are prioritized so hold updates stay stable.
   */
  async selectGeneralAdmissionTicketIds(
    eventId: string,
    quantity: number,
    currentHold?: Hold,
  ): Promise<string[]> {
    if (quantity === 0) return [];

    const candidates = await db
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

  /**
   * Finds nearby available seated tickets in the same tier(s) when a seat race triggers HTTP 409
   * (Layer 6 & api-gateway §4: loser gets 409 + nearest free seats).
   */
  async findNearestAvailableSeats(
    eventId: string,
    requestedSeatIds: string[],
    limit = 4,
  ): Promise<SuggestedSeat[]> {
    if (requestedSeatIds.length === 0) return [];

    const requestedRows = await db
      .select({
        tierId: tickets.tierId,
        rowLabel: seatMapSeats.rowLabel,
        seatNumber: seatMapSeats.seatNumber,
      })
      .from(tickets)
      .innerJoin(seatMapSeats, eq(tickets.seatId, seatMapSeats.id))
      .where(and(eq(tickets.eventId, eventId), inArray(tickets.id, requestedSeatIds)));

    const targetTierIds = [
      ...new Set(
        requestedRows.map((row) => row.tierId).filter((value): value is string => value !== null),
      ),
    ];
    if (targetTierIds.length === 0) return [];

    const candidates = await db
      .select({
        ticketId: tickets.id,
        tierName: eventTiers.name,
        rowLabel: seatMapSeats.rowLabel,
        seatNumber: seatMapSeats.seatNumber,
      })
      .from(tickets)
      .innerJoin(seatMapSeats, eq(tickets.seatId, seatMapSeats.id))
      .innerJoin(eventTiers, eq(tickets.tierId, eventTiers.id))
      .where(
        and(
          eq(tickets.eventId, eventId),
          inArray(tickets.tierId, targetTierIds),
          eq(tickets.status, TicketStatus.Available),
          isNotNull(tickets.seatId),
          isNull(tickets.deletedAt),
          isNull(eventTiers.deletedAt),
        ),
      )
      .orderBy(asc(seatMapSeats.rowLabel), asc(seatMapSeats.seatNumber))
      .limit(100);

    const filteredCandidates = candidates.filter(
      (candidate) => !requestedSeatIds.includes(candidate.ticketId),
    );
    if (filteredCandidates.length === 0) return [];

    const holdStates = await this.getTicketHoldStates(
      eventId,
      filteredCandidates.map((candidate) => candidate.ticketId),
    );
    const anchor = requestedRows[0];
    const freeCandidates = filteredCandidates.filter((_, index) => holdStates[index] === null);

    if (anchor) {
      freeCandidates.sort((left, right) => {
        const leftSameRow = left.rowLabel === anchor.rowLabel ? 0 : 1;
        const rightSameRow = right.rowLabel === anchor.rowLabel ? 0 : 1;
        if (leftSameRow !== rightSameRow) return leftSameRow - rightSameRow;
        return (
          Math.abs(left.seatNumber - anchor.seatNumber) -
          Math.abs(right.seatNumber - anchor.seatNumber)
        );
      });
    }

    return freeCandidates.slice(0, limit).map((candidate) => ({
      ticketId: candidate.ticketId,
      tier: tierId(candidate.tierName),
      row: candidate.rowLabel,
      number: candidate.seatNumber,
    }));
  }

  /**
   * Layer 4 + Layer 6: Atomically claims idempotency key, single active hold per
   * fan, and all requested ticket keys in Cell Redis. Only newly created holds schedule an
   * expiry job and broadcast to the live seat stream.
   */
  async claimTicketHold(hold: Hold): Promise<Hold> {
    if (!hold.userId) {
      throw new Error("Ticket hold must belong to an authenticated user");
    }
    const ticketKeys = hold.ticketIds.map((id) => ticketHoldKey(hold.eventId, id));
    const ttlMs = hold.expiresAtMs - Date.now();
    if (ttlMs <= 0) throw new Error("Cannot reserve tickets with an expired hold");

    const result = await holdCache.reserveResources({
      recordKey: holdKey(hold.eventId, hold.id),
      expiryKey: expiryKey(hold.eventId),
      idempotencyKey: idempotencyKey(hold.eventId, hold.idempotencyKey),
      activeHoldKey: fanActiveHoldKey(hold.eventId, hold.userId),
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
    if (result.status === ResourceReservationStatus.ActiveHoldExists) {
      throw new ActiveHoldExistsError(result.reservationId);
    }

    const saved = await this.getHold(hold.eventId, result.reservationId);
    if (!saved) throw new Error("Ticket reservation was not persisted");
    if (result.status === ResourceReservationStatus.Reserved && saved.status === HoldStatus.Held) {
      await this.scheduleExpiry(saved);
      await publishSeatChange(saved.eventId, saved.ticketIds, HoldStatus.Held, saved.expiresAtMs);
    }
    return saved;
  }

  /**
   * Atomically updates an existing hold's seat selection in Redis using monotonic revision checks
   * and broadcasts only the added/removed seat deltas to Centrifugo.
   */
  async updateTicketHold(
    hold: Hold,
    desiredTicketIds: string[],
  ): Promise<{
    status: ResourceSynchronizationStatus;
    hold: Hold | undefined;
  }> {
    if (!hold.userId) {
      throw new Error("Ticket hold must belong to an authenticated user");
    }
    const current = await this.getHold(hold.eventId, hold.id);
    if (!current || current.status !== HoldStatus.Held || current.expiresAtMs <= Date.now()) {
      return { status: ResourceSynchronizationStatus.Conflict, hold: current };
    }

    const record =
      desiredTicketIds.length === 0
        ? {
            ...current,
            revision: hold.revision,
            status: HoldStatus.Available,
            ticketIds: [],
            items: [],
          }
        : hold;

    const result = await holdCache.synchronizeResources({
      recordKey: holdKey(hold.eventId, hold.id),
      expiryKey: expiryKey(hold.eventId),
      revisionKey: holdRevisionKey(hold.eventId, hold.id),
      activeHoldKey: fanActiveHoldKey(hold.eventId, hold.userId),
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

    if (desiredTicketIds.length > 0) {
      await this.scheduleExpiry(record);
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

  /** Finalizes a hold in Redis (sold or freed)
   * and broadcasts changed tickets to Centrifugo. */
  async releaseHold(hold: Hold, status: HoldStatus): Promise<void> {
    const changedTicketIds = await holdCache.finalizeReservation({
      recordKey: holdKey(hold.eventId, hold.id),
      expiryKey: expiryKey(hold.eventId),
      ...(hold.userId ? { activeHoldKey: fanActiveHoldKey(hold.eventId, hold.userId) } : {}),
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
