import { relations } from "drizzle-orm";
import { seatMapSeats } from "../seat-map-seats/table";
import { seatMaps } from "../seat-maps/table";
import { tickets } from "../tickets/table";
import { seatMapSections } from "./table";

export const seatMapSectionsCatalogRelations = relations(seatMapSections, ({ one, many }) => ({
  seatMap: one(seatMaps, {
    fields: [seatMapSections.seatMapId],
    references: [seatMaps.id],
  }),
  seats: many(seatMapSeats),
}));

export const seatMapSectionsShardRelations = relations(seatMapSections, ({ one, many }) => ({
  seatMap: one(seatMaps, {
    fields: [seatMapSections.seatMapId],
    references: [seatMaps.id],
  }),
  seats: many(seatMapSeats),
  tickets: many(tickets),
}));
