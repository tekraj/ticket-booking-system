import { integer, smallint, text, uuid } from "drizzle-orm/pg-core";
import { SEAT_MAP_STATUSES } from "../../constants/seat-maps";
import { id, restrict, timestamps, timestamptz } from "../columns";
import { venues } from "../venues/table";

export const seatMapsColumns = {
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
};
