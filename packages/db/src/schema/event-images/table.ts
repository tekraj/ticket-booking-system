import { sql } from "drizzle-orm";
import { index, pgTable, uniqueIndex } from "drizzle-orm/pg-core";
import { eventImagesColumns } from "./columns";

export const eventImages = pgTable("event_images", eventImagesColumns, (t) => [
  index("event_images_event_idx").on(t.eventId),
  uniqueIndex("event_images_one_cover_uq")
    .on(t.eventId)
    .where(sql`${t.isCover} and ${t.deletedAt} is null`),
]);
