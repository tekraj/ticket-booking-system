import { sql } from "drizzle-orm";
import { pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, live, restrict, timestamps } from "../columns.js";
import { countries } from "./countries.js";

export const cities = pgTable(
  "cities",
  {
    id: id(),
    countryId: uuid("country_id")
      .notNull()
      .references(() => countries.id, restrict),
    name: text("name").notNull(),
    region: text("region"),
    timeZone: text("time_zone").notNull(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("cities_country_region_name_uq")
      .on(t.countryId, sql`coalesce(${t.region}, '')`, t.name)
      .where(live(t.deletedAt)),
  ],
);
