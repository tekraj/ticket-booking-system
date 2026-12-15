import type { SeatStatus, TierId } from "@dhoomdhaam/types";

export type SeatedTierId = TierId.Vip | TierId.Front;

export type EventSummary = {
  id: string;
  slug: string;
  title: string;
  artist: string;
  genre: string;
  venue: string;
  city: string;
  country: string;
  timeZone: string;
  startsAt: string;
  publishedAt: string;
  hue: number;
  prices: Record<TierId, number>;
  available: Record<TierId, number>;
  fromPrice?: number;
  soldOut: boolean;
};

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
  seatsById: Record<string, Seat>;
  statusByTicketId: Record<string, SeatStatus>;
  expiresAtByTicketId: Record<string, number>;
  ga: { capacity: number; remaining: number; ticketIds: string[] };
  available: Record<TierId, number>;
  prices: Record<TierId, number>;
};

export type EventDetails = {
  event: EventSummary & { description: string; endsAt: string | null };
  plan: SeatPlan;
};
