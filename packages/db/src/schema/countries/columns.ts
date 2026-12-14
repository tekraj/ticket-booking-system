import { char, text } from "drizzle-orm/pg-core";
import { id, timestamps } from "../columns";

export const countriesColumns = {
  id: id(),
  isoCode: char("iso_code", { length: 2 }).notNull(),
  name: text("name").notNull(),
  homeRegion: text("home_region").notNull(),
  ...timestamps(),
};
