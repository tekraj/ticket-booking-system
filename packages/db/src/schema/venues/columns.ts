import { numeric, text, uuid } from "drizzle-orm/pg-core";
import { id, restrict, timestamps } from "../columns";
import { cities } from "../cities/table";

export const venuesColumns = {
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
};
