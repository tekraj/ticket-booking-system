import { relations } from "drizzle-orm";
import { countries } from "../countries/table";
import { venues } from "../venues/table";
import { cities } from "./table";

export const citiesRelations = relations(cities, ({ one, many }) => ({
  country: one(countries, { fields: [cities.countryId], references: [countries.id] }),
  venues: many(venues),
}));
