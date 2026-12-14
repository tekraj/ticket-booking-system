import { TIERS, type SeatedTierId, type TierId } from "../lib/tiers";
import type { EventSummary } from "./events";

/**
 * Static stand-in for an event's seat plan and live availability. The layout is the
 * same for every event; seat statuses are generated from the event id, so each event
 * looks different but stays the same across reloads.
 *
 *            [ STAGE ]
 *   VIP        rows A–B   10 seats each
 *   Front Row  rows C–G   5 | 12 | 5 seats, two aisles
 *   GA         standing floor, counted, not numbered
 */
export type SeatStatus = "available" | "held" | "sold";

export type Seat = {
  id: string;
  tier: SeatedTierId;
  row: string;
  number: number;
  status: SeatStatus;
};

export type SeatRow = { label: string; blocks: Seat[][] };
export type SeatSection = { tier: SeatedTierId; rows: SeatRow[] };

export type SeatPlan = {
  sections: SeatSection[];
  seatsById: Map<string, Seat>;
  ga: { capacity: number; remaining: number };
  /** Tickets still on sale per tier. */
  available: Record<TierId, number>;
};

const LAYOUT: { tier: SeatedTierId; rows: string[]; blocks: number[] }[] = [
  { tier: "vip", rows: ["A", "B"], blocks: [10] },
  { tier: "front", rows: ["C", "D", "E", "F", "G"], blocks: [5, 12, 5] },
];
const GA_CAPACITY = 300;
const HELD_SHARE = 0.05;

const cache = new Map<string, SeatPlan>();

export function getSeatPlan(event: EventSummary): SeatPlan {
  const cached = cache.get(event.id);
  if (cached) return cached;

  const random = seededRandom(event.id);
  const soldShare = event.soldOut ? 1 : 0.1 + random() * 0.7;
  const statusOf = (): SeatStatus => {
    const roll = random();
    if (roll < soldShare) return "sold";
    return roll < soldShare + HELD_SHARE ? "held" : "available";
  };

  const seatsById = new Map<string, Seat>();
  const available: Record<TierId, number> = { vip: 0, front: 0, ga: 0 };

  const sections = LAYOUT.map(({ tier, rows, blocks }) => ({
    tier,
    rows: rows.map((label) => {
      let number = 0;
      return {
        label,
        blocks: blocks.map((size) =>
          Array.from({ length: size }, () => {
            number += 1;
            const seat: Seat = { id: `${tier}-${label}${number}`, tier, row: label, number, status: statusOf() };
            seatsById.set(seat.id, seat);
            if (seat.status === "available") available[tier] += 1;
            return seat;
          }),
        ),
      };
    }),
  }));

  const remaining = event.soldOut ? 0 : Math.round(GA_CAPACITY * (1 - soldShare - HELD_SHARE));
  available.ga = Math.max(0, remaining);

  const plan: SeatPlan = { sections, seatsById, ga: { capacity: GA_CAPACITY, remaining: available.ga }, available };
  cache.set(event.id, plan);
  return plan;
}

/** Cheapest tier still on sale, or undefined when the event is sold out. */
export function lowestAvailablePrice(plan: SeatPlan): number | undefined {
  const prices = (Object.keys(plan.available) as TierId[])
    .filter((tier) => plan.available[tier] > 0)
    .map((tier) => TIERS[tier].price);
  return prices.length ? Math.min(...prices) : undefined;
}

/** Deterministic PRNG (FNV-1a hash of the seed into mulberry32). */
function seededRandom(seed: string): () => number {
  let state = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    state ^= seed.charCodeAt(i);
    state = Math.imul(state, 16777619);
  }
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
