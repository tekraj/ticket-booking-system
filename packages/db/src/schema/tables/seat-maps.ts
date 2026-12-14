import { check, integer, pgTable, smallint, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { SEAT_MAP_STATUSES } from "../../constants/seat-maps.js";
import { id, oneOf, restrict, timestamps, timestamptz } from "../columns.js";
import { venues } from "./venues.js";

export const seatMaps = pgTable(
  "seat_maps",
  {
    id: id(),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id, restrict),
    name: text("name").notNull(),
    version: smallint("version").notNull().default(1),
    basedOnId: uuid("based_on_id"),
    status: text("status", { enum: SEAT_MAP_STATUSES }).notNull().default(SEAT_MAP_STATUSES[0]),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    backgroundImageKey: text("background_image_key"),
    capacity: integer("capacity"),
    publishedAt: timestamptz("published_at"),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("seat_maps_venue_name_version_uq").on(t.venueId, t.name, t.version),
    check("seat_maps_status_check", oneOf(t.status, SEAT_MAP_STATUSES)),
  ],
);
