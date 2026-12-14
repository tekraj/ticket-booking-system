import { sql } from "drizzle-orm";
import { index, pgTable, uniqueIndex } from "drizzle-orm/pg-core";
import { venueImagesColumns } from "./columns";

export const venueImages = pgTable("venue_images", venueImagesColumns, (t) => [
  index("venue_images_venue_idx").on(t.venueId),
  uniqueIndex("venue_images_one_cover_uq")
    .on(t.venueId)
    .where(sql`${t.isCover} and ${t.deletedAt} is null`),
]);
