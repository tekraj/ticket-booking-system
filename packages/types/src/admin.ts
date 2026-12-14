import { z } from "zod";
import type { EventStatus } from "./constants/events";

const tierInputSchema = z.object({
  price: z.number().min(0).max(100_000).multipleOf(0.01),
  capacity: z.number().int().min(1).max(10_000),
});

export const createEventInputSchema = z.object({
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().max(5000).default(""),
  genre: z.string().trim().min(2).max(80),
  performer: z.string().trim().min(2).max(120),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime().optional(),
  country: z.object({
    code: z.string().trim().length(2).transform((value) => value.toUpperCase()),
    name: z.string().trim().min(2).max(100),
    homeRegion: z.enum(["us", "eu", "ap"]),
  }),
  city: z.object({
    name: z.string().trim().min(2).max(100),
    region: z.string().trim().max(100).default(""),
    timeZone: z.string().trim().min(1).max(100),
  }),
  venue: z.object({
    name: z.string().trim().min(2).max(160),
    addressLine1: z.string().trim().min(2).max(200),
    addressLine2: z.string().trim().max(200).default(""),
    postalCode: z.string().trim().max(30).default(""),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
  }),
  tiers: z.object({
    vip: tierInputSchema,
    frontRow: tierInputSchema,
    ga: tierInputSchema,
  }),
});
export type CreateEventInput = z.infer<typeof createEventInputSchema>;

export const adminLoginInputSchema = z.object({
  username: z.string().min(1).max(100),
  password: z.string().min(1).max(200),
});
export type AdminLoginInput = z.infer<typeof adminLoginInputSchema>;
export type AdminLoginResult = { username: string; token: string };

export type AdminEventStatus = EventStatus;
export type AdminEventSummary = {
  id: string;
  title: string;
  slug: string;
  status: AdminEventStatus;
  startsAt: string;
  venue: string;
  city: string;
  capacity: number;
  sold: number;
  tiers: { name: string; priceCents: number; capacity: number | null }[];
};

export type CreatedEvent = {
  id: string;
  title: string;
  slug: string;
  startsAt: string;
  capacity: number;
};
