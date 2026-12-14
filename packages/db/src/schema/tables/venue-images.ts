import { sql } from "drizzle-orm";
import { index, pgTable, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, imageColumns, restrict, timestamps } from "../columns.js";
import { venues } from "./venues.js";

export const venueImages = pgTable(
  "venue_images",
  {
    id: id(),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id, restrict),
    ...imageColumns(),
    ...timestamps(),
  },
  (t) => [
    index("venue_images_venue_idx").on(t.venueId),
    uniqueIndex("venue_images_one_cover_uq")
      .on(t.venueId)
      .where(sql`${t.isCover} and ${t.deletedAt} is null`),
  ],
);
