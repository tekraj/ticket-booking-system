import { sql } from "drizzle-orm";
import { pgTable, uniqueIndex } from "drizzle-orm/pg-core";
import { live } from "../columns";
import { citiesColumns } from "./columns";

export const cities = pgTable("cities", citiesColumns, (t) => [
  uniqueIndex("cities_country_region_name_uq")
    .on(t.countryId, sql`coalesce(${t.region}, '')`, t.name)
    .where(live(t.deletedAt)),
]);
