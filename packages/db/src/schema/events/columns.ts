import { smallint, text, uuid } from "drizzle-orm/pg-core";
import { DEFAULT_HOLD_MINUTES, EventStatus, MAX_TICKETS_PER_FAN } from "../../constants/events";
import { enumValues, id, restrict, timestamps, timestamptz } from "../columns";
import { genres } from "../genres/table";
import { seatMaps } from "../seat-maps/table";
import { venues } from "../venues/table";

export const eventsColumns = {
  id: id(),
  cell: text("cell").notNull(),
  slug: text("slug").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  genreId: uuid("genre_id")
    .notNull()
    .references(() => genres.id, restrict),
  venueId: uuid("venue_id")
    .notNull()
    .references(() => venues.id, restrict),
  seatMapId: uuid("seat_map_id").references(() => seatMaps.id, restrict),
  startsAt: timestamptz("starts_at").notNull(),
  endsAt: timestamptz("ends_at"),
  doorsOpenAt: timestamptz("doors_open_at"),
  status: text("status", { enum: enumValues(EventStatus) })
    .notNull()
    .default(EventStatus.Draft),
  onSaleAt: timestamptz("on_sale_at"),
  publishedAt: timestamptz("published_at"),
  maxTicketsPerFan: smallint("max_tickets_per_fan").notNull().default(MAX_TICKETS_PER_FAN),
  holdMinutes: smallint("hold_minutes").notNull().default(DEFAULT_HOLD_MINUTES),
  coverHue: smallint("cover_hue").notNull().default(0),
  ...timestamps(),
};
