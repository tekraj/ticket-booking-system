import { pgTable, uniqueIndex } from "drizzle-orm/pg-core";
import { countriesColumns } from "./columns";

export const countries = pgTable("countries", countriesColumns, (t) => [
  uniqueIndex("countries_iso_code_uq").on(t.isoCode),
]);
