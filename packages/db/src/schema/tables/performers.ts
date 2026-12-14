import { pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import { id, live, timestamps } from "../columns.js";

export const performers = pgTable(
  "performers",
  {
    id: id(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    bio: text("bio").notNull().default(""),
    imageKey: text("image_key"),
    ...timestamps(),
  },
  (t) => [uniqueIndex("performers_slug_uq").on(t.slug).where(live(t.deletedAt))],
);
