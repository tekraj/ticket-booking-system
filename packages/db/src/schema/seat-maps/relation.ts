import { relations } from "drizzle-orm";
import { events } from "../events/table";
import { seatMapSections } from "../seat-map-sections/table";
import { venues } from "../venues/table";
import { seatMaps } from "./table";

export const seatMapsCatalogRelations = relations(seatMaps, ({ one, many }) => ({
  venue: one(venues, { fields: [seatMaps.venueId], references: [venues.id] }),
  sections: many(seatMapSections),
}));

export const seatMapsShardRelations = relations(seatMaps, ({ one, many }) => ({
  venue: one(venues, { fields: [seatMaps.venueId], references: [venues.id] }),
  sections: many(seatMapSections),
  events: many(events),
}));
