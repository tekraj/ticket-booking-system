import { sql } from "drizzle-orm";
import { check, index, pgTable, uniqueIndex } from "drizzle-orm/pg-core";
import { live } from "../columns";
import { venuesColumns } from "./columns";

export const venues = pgTable("venues", venuesColumns, (t) => [
  uniqueIndex("venues_slug_uq").on(t.slug).where(live(t.deletedAt)),
  index("venues_city_idx").on(t.cityId),
  check("venues_latitude_check", sql`${t.latitude} between -90 and 90`),
  check("venues_longitude_check", sql`${t.longitude} between -180 and 180`),
]);
