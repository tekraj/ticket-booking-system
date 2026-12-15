import { check, index, pgTable, uniqueIndex } from "drizzle-orm/pg-core";
import { EventStatus } from "../../constants/events";
import { live, oneOf } from "../columns";
import { eventsColumns } from "./columns";

export const events = pgTable("events", eventsColumns, (t) => [
  uniqueIndex("events_slug_uq").on(t.slug).where(live(t.deletedAt)),
  index("events_status_published_idx").on(t.status, t.publishedAt.desc()),
  index("events_starts_at_idx").on(t.startsAt),
  index("events_venue_idx").on(t.venueId),
  index("events_genre_idx").on(t.genreId),
  check("events_status_check", oneOf(t.status, Object.values(EventStatus))),
]);
