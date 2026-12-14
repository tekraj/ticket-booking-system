import { text, uuid } from "drizzle-orm/pg-core";
import { id, restrict, timestamps } from "../columns";
import { countries } from "../countries/table";

export const citiesColumns = {
  id: id(),
  countryId: uuid("country_id")
    .notNull()
    .references(() => countries.id, restrict),
  name: text("name").notNull(),
  region: text("region"),
  timeZone: text("time_zone").notNull(),
  ...timestamps(),
};
