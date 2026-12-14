import { char, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import { id, timestamps } from "../columns.js";

export const countries = pgTable(
  "countries",
  {
    id: id(),
    isoCode: char("iso_code", { length: 2 }).notNull(),
    name: text("name").notNull(),
    homeRegion: text("home_region").notNull(),
    ...timestamps(),
  },
  (t) => [uniqueIndex("countries_iso_code_uq").on(t.isoCode)],
);
