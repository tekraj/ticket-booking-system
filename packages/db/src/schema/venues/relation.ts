import { relations } from "drizzle-orm";
import { cities } from "../cities/table";
import { events } from "../events/table";
import { seatMaps } from "../seat-maps/table";
import { venueImages } from "../venue-images/table";
import { venues } from "./table";

export const venuesCatalogRelations = relations(venues, ({ one, many }) => ({
  city: one(cities, { fields: [venues.cityId], references: [cities.id] }),
  images: many(venueImages),
  seatMaps: many(seatMaps),
}));

export const venuesShardRelations = relations(venues, ({ one, many }) => ({
  city: one(cities, { fields: [venues.cityId], references: [cities.id] }),
  seatMaps: many(seatMaps),
  events: many(events),
}));
