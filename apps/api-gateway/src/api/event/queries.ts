import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { db, events } from "@dhoomdhaam/db";
import { EventStatus, EVENTS_PAGE_SIZE, SeatStatus, TicketStatus, TierId } from "@dhoomdhaam/types";
import type { ListEventsInput } from "@api-gateway/api/event/schemas";
import { HoldService } from "@api-gateway/services/holds";
import { ticketStatus, tierId } from "@api-gateway/utils/event-utils";

const holdService = new HoldService();

type SeatedTierId = TierId.Vip | TierId.Front;
type Seat = {
  id: string;
  tier: SeatedTierId;
  row: string;
  number: number;
  status: SeatStatus;
};

function normalizeText(value: string): string {
  return value.trim().toLocaleLowerCase();
}

async function loadPublishedEvents() {
  return db.query.events.findMany({
    where: and(eq(events.status, EventStatus.Published), isNull(events.deletedAt)),
    orderBy: [desc(events.publishedAt), asc(events.startsAt)],
    with: {
      venue: { with: { city: { with: { country: true } } } },
      genre: true,
      performers: { with: { performer: true } },
      tiers: true,
      tickets: { with: { seat: true, section: true, tier: true } },
    },
  });
}

function summary(event: Awaited<ReturnType<typeof loadPublishedEvents>>[number]) {
  const available: Record<TierId, number> = {
    [TierId.Vip]: 0,
    [TierId.Front]: 0,
    [TierId.Ga]: 0,
  };
  for (const ticket of event.tickets) {
    if (ticket.deletedAt !== null || ticket.status !== TicketStatus.Available) continue;
    const tier = ticket.tier ? tierId(ticket.tier.name) : TierId.Ga;
    available[tier] += 1;
  }
  const prices: Record<TierId, number> = {
    [TierId.Vip]: 0,
    [TierId.Front]: 0,
    [TierId.Ga]: 0,
  };
  for (const tier of event.tiers) {
    if (tier.deletedAt !== null) continue;
    prices[tierId(tier.name)] = tier.priceCents / 100;
  }
  const availablePrices = (Object.keys(available) as TierId[])
    .filter((tier) => available[tier] > 0)
    .map((tier) => prices[tier]);
  const country = event.venue.city.country;

  return {
    id: event.id,
    slug: event.slug,
    title: event.title,
    artist:
      event.performers.slice().sort((left, right) => left.billingOrder - right.billingOrder)[0]
        ?.performer.name ?? "Various Artists",
    genre: event.genre.name,
    venue: event.venue.name,
    city: event.venue.city.name,
    country: country.name,
    timeZone: event.venue.city.timeZone,
    startsAt: event.startsAt.toISOString(),
    publishedAt: event.publishedAt?.toISOString() ?? event.createdAt.toISOString(),
    hue: event.coverHue,
    prices,
    available,
    fromPrice: availablePrices.length > 0 ? Math.min(...availablePrices) : undefined,
    soldOut: availablePrices.length === 0,
  };
}

export async function getEventDetails(eventId: string) {
  const allEvents = await loadPublishedEvents();
  const event = allEvents.find((item) => item.id === eventId);
  if (!event) throw new TRPCError({ code: "NOT_FOUND", message: "Event not found" });

  const tickets = event.tickets.filter((ticket) => ticket.deletedAt === null);
  const ticketIds = tickets.map((ticket) => ticket.id);
  const holdValues = await holdService.getTicketHoldStates(event.id, ticketIds);
  const holds = new Map<string, number>();
  const holdIds = [
    ...new Set(
      holdValues.filter((value): value is string => value !== null && value !== TicketStatus.Sold),
    ),
  ];
  const holdRecords = await Promise.all(
    holdIds.map((holdId) => holdService.getHold(event.id, holdId)),
  );
  for (const hold of holdRecords) {
    if (!hold) continue;
    for (const ticketId of hold.ticketIds) holds.set(ticketId, hold.expiresAtMs);
  }

  const statusByTicketId: Record<string, SeatStatus> = {};
  const expiresAtByTicketId: Record<string, number> = {};
  const seatsById: Record<string, Seat> = {};
  const rowsByTier = new Map<SeatedTierId, Map<string, Seat[]>>();
  const gaTicketIds: string[] = [];
  const ticketsById = new Map(tickets.map((ticket) => [ticket.id, ticket]));

  for (let index = 0; index < tickets.length; index += 1) {
    const ticket = tickets[index];
    if (!ticket) continue;
    const state = ticketStatus(ticket.status, holdValues[index] ?? null);
    statusByTicketId[ticket.id] = state.status;
    const expiresAtMs = holds.get(ticket.id);
    if (expiresAtMs !== undefined) expiresAtByTicketId[ticket.id] = expiresAtMs;

    if (!ticket.seat || !ticket.tier) {
      gaTicketIds.push(ticket.id);
      continue;
    }
    const sectionTier = tierId(ticket.tier.name);
    if (sectionTier === TierId.Ga) continue;
    const seat = {
      id: ticket.id,
      tier: sectionTier,
      row: ticket.seat.rowLabel,
      number: ticket.seat.seatNumber,
      status: state.status,
    };
    seatsById[ticket.id] = seat;
    let rows = rowsByTier.get(sectionTier);
    if (!rows) {
      rows = new Map();
      rowsByTier.set(sectionTier, rows);
    }
    const row = rows.get(seat.row) ?? [];
    row.push(seat);
    rows.set(seat.row, row);
  }

  const sections = ([TierId.Vip, TierId.Front] as const)
    .filter((tier) => (rowsByTier.get(tier)?.size ?? 0) > 0)
    .map((tier) => ({
      tier,
      rows: [...(rowsByTier.get(tier)?.entries() ?? [])]
        .sort(([left], [right]) => left.localeCompare(right, undefined, { numeric: true }))
        .map(([label, rowSeats]) => ({
          label,
          blocks: [rowSeats.sort((left, right) => left.number - right.number)],
        })),
    }));

  const available: Record<TierId, number> = {
    [TierId.Vip]: 0,
    [TierId.Front]: 0,
    [TierId.Ga]: 0,
  };
  for (const [ticketId, status] of Object.entries(statusByTicketId)) {
    if (status !== SeatStatus.Available) continue;
    const ticket = ticketsById.get(ticketId);
    if (ticket?.tier) available[tierId(ticket.tier.name)] += 1;
  }
  const prices: Record<TierId, number> = {
    [TierId.Vip]: 0,
    [TierId.Front]: 0,
    [TierId.Ga]: 0,
  };
  for (const tier of event.tiers) {
    if (tier.deletedAt === null) prices[tierId(tier.name)] = tier.priceCents / 100;
  }
  const eventSummary = summary(event);

  return {
    event: {
      ...eventSummary,
      description: event.description,
      startsAt: event.startsAt.toISOString(),
      endsAt: event.endsAt?.toISOString() ?? null,
    },
    plan: {
      sections,
      seatsById,
      statusByTicketId,
      expiresAtByTicketId,
      ga: {
        capacity:
          event.tiers.find((tier) => tier.name === "General Admission")?.capacity ??
          gaTicketIds.length,
        remaining: available[TierId.Ga],
        ticketIds: gaTicketIds,
      },
      available,
      prices,
    },
  };
}

export async function listEvents(input: ListEventsInput) {
  const query = normalizeText(input.q ?? "");
  const allEvents = await loadPublishedEvents();
  const matching = allEvents.map(summary).filter((event) => {
    if (!query) return true;
    return [event.title, event.artist, event.venue, event.city, event.country, event.genre].some(
      (value) => normalizeText(value).includes(query),
    );
  });
  const pageCount = Math.max(1, Math.ceil(matching.length / EVENTS_PAGE_SIZE));
  const page = Math.min(input.page, pageCount);
  return {
    items: matching.slice((page - 1) * EVENTS_PAGE_SIZE, page * EVENTS_PAGE_SIZE),
    total: matching.length,
    page,
    pageCount,
  };
}
