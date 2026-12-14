import { relations } from "drizzle-orm";
import { cities } from "../cities/table";
import { countries } from "./table";

export const countriesRelations = relations(countries, ({ many }) => ({
  cities: many(cities),
}));
