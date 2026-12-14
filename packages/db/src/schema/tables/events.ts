import { sql } from "drizzle-orm";
import { check, index, pgTable, smallint, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import {
  DEFAULT_HOLD_MINUTES,
  EVENT_STATUSES,
  MAX_TICKETS_PER_FAN,
} from "../../constants/events.js";
import { id, live, oneOf, restrict, timestamps, timestamptz } from "../columns.js";
import { genres } from "./genres.js";
import { seatMaps } from "./seat-maps.js";
import { venues } from "./venues.js";

export const events = pgTable(
  "events",
  {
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
    status: text("status", { enum: EVENT_STATUSES }).notNull().default(EVENT_STATUSES[0]),
    onSaleAt: timestamptz("on_sale_at"),
    publishedAt: timestamptz("published_at"),
    maxTicketsPerFan: smallint("max_tickets_per_fan").notNull().default(MAX_TICKETS_PER_FAN),
    holdMinutes: smallint("hold_minutes").notNull().default(DEFAULT_HOLD_MINUTES),
    coverHue: smallint("cover_hue").notNull().default(0),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("events_slug_uq").on(t.slug).where(live(t.deletedAt)),
    index("events_status_published_idx").on(t.status, t.publishedAt.desc()),
    index("events_starts_at_idx").on(t.startsAt),
    index("events_venue_idx").on(t.venueId),
    index("events_genre_idx").on(t.genreId),
    check("events_status_check", oneOf(t.status, EVENT_STATUSES)),
  ],
);
