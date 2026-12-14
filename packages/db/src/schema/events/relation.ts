import { relations } from "drizzle-orm";
import { bookings } from "../bookings/table";
import { eventImages } from "../event-images/table";
import { eventPerformers } from "../event-performers/table";
import { eventTiers } from "../event-tiers/table";
import { genres } from "../genres/table";
import { seatMaps } from "../seat-maps/table";
import { tickets } from "../tickets/table";
import { venues } from "../venues/table";
import { events } from "./table";

export const eventsRelations = relations(events, ({ one, many }) => ({
  venue: one(venues, { fields: [events.venueId], references: [venues.id] }),
  seatMap: one(seatMaps, { fields: [events.seatMapId], references: [seatMaps.id] }),
  genre: one(genres, { fields: [events.genreId], references: [genres.id] }),
  performers: many(eventPerformers),
  images: many(eventImages),
  tiers: many(eventTiers),
  tickets: many(tickets),
  bookings: many(bookings),
}));
