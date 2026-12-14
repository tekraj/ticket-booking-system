import { relations } from "drizzle-orm";
import { seatMapSections } from "../seat-map-sections/table";
import { tickets } from "../tickets/table";
import { seatMapSeats } from "./table";

export const seatMapSeatsCatalogRelations = relations(seatMapSeats, ({ one }) => ({
  section: one(seatMapSections, {
    fields: [seatMapSeats.sectionId],
    references: [seatMapSections.id],
  }),
}));

export const seatMapSeatsShardRelations = relations(seatMapSeats, ({ one, many }) => ({
  section: one(seatMapSections, {
    fields: [seatMapSeats.sectionId],
    references: [seatMapSections.id],
  }),
  tickets: many(tickets),
}));
