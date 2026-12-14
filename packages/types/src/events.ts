import { z } from "zod";
export const EVENTS_PAGE_SIZE = 12;
import type { SeatedTierId, TierId } from "./constants/events";

export const listEventsInputSchema = z.object({
  q: z.string().trim().max(120).optional(),
  page: z.number().int().min(1).default(1),
});
export type ListEventsInput = z.infer<typeof listEventsInputSchema>;

export const eventIdInputSchema = z.object({ eventId: z.string().uuid() });

export const seatStatusSchema = z.enum(["available", "held", "sold", "blocked"]);
export type SeatStatus = z.infer<typeof seatStatusSchema>;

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

export type EventsPage = {
  items: EventSummary[];
  total: number;
  page: number;
  pageCount: number;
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
