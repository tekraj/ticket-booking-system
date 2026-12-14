import { sql } from "drizzle-orm";
import { check, index, numeric, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, live, restrict, timestamps } from "../columns.js";
import { cities } from "./cities.js";

export const venues = pgTable(
  "venues",
  {
    id: id(),
    cityId: uuid("city_id")
      .notNull()
      .references(() => cities.id, restrict),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description").notNull().default(""),
    addressLine1: text("address_line1").notNull(),
    addressLine2: text("address_line2"),
    postalCode: text("postal_code"),
    latitude: numeric("latitude", { precision: 9, scale: 6, mode: "number" }).notNull(),
    longitude: numeric("longitude", { precision: 9, scale: 6, mode: "number" }).notNull(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("venues_slug_uq").on(t.slug).where(live(t.deletedAt)),
    index("venues_city_idx").on(t.cityId),
    check("venues_latitude_check", sql`${t.latitude} between -90 and 90`),
    check("venues_longitude_check", sql`${t.longitude} between -180 and 180`),
  ],
);
