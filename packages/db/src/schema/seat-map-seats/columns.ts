import { boolean, real, smallint, text, uuid } from "drizzle-orm/pg-core";
import { id, restrict, timestamps } from "../columns";
import { seatMapSections } from "../seat-map-sections/table";

export const seatMapSeatsColumns = {
  id: id(),
  sectionId: uuid("section_id")
    .notNull()
    .references(() => seatMapSections.id, restrict),
  rowLabel: text("row_label").notNull(),
  seatNumber: smallint("seat_number").notNull(),
  x: real("x").notNull(),
  y: real("y").notNull(),
  isAccessible: boolean("is_accessible").notNull().default(false),
  isRestrictedView: boolean("is_restricted_view").notNull().default(false),
  ...timestamps(),
};
