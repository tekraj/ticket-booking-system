import type { EventStatus } from "@dhoomdhaam/types";

export type AdminEventSummary = {
  id: string;
  title: string;
  slug: string;
  status: EventStatus;
  startsAt: string;
  venue: string;
  city: string;
  capacity: number;
  sold: number;
  tiers: { name: string; priceCents: number; capacity: number | null }[];
};
