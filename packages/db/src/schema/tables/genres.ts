import { pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import { id, live, timestamps } from "../columns.js";

export const genres = pgTable(
  "genres",
  {
    id: id(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    ...timestamps(),
  },
  (t) => [uniqueIndex("genres_slug_uq").on(t.slug).where(live(t.deletedAt))],
);
