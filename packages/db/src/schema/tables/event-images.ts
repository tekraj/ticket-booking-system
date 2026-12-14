import { sql } from "drizzle-orm";
import { index, pgTable, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, imageColumns, restrict, timestamps } from "../columns.js";
import { events } from "./events.js";

export const eventImages = pgTable(
  "event_images",
  {
    id: id(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, restrict),
    ...imageColumns(),
    ...timestamps(),
  },
  (t) => [
    index("event_images_event_idx").on(t.eventId),
    uniqueIndex("event_images_one_cover_uq")
      .on(t.eventId)
      .where(sql`${t.isCover} and ${t.deletedAt} is null`),
  ],
);
