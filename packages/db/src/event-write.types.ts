import type { HomeRegion } from "@dhoomdhaam/types";

export type CreateEventInput = {
  title: string;
  description: string;
  genre: string;
  performer: string;
  startsAt: string;
  endsAt?: string;
  country: {
    code: string;
    name: string;
    homeRegion: HomeRegion;
  };
  city: {
    name: string;
    region: string;
    timeZone: string;
  };
  venue: {
    name: string;
    addressLine1: string;
    addressLine2: string;
    postalCode: string;
    latitude: number;
    longitude: number;
  };
  tiers: {
    vip: { price: number; capacity: number };
    frontRow: { price: number; capacity: number };
    ga: { price: number; capacity: number };
  };
};

export type CreatedEvent = {
  id: string;
  title: string;
  slug: string;
  startsAt: string;
  capacity: number;
};
