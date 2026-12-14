import {
  boolean,
  index,
  pgTable,
  real,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { id, live, restrict, timestamps } from "../columns.js";
import { seatMapSections } from "./seat-map-sections.js";

export const seatMapSeats = pgTable(
  "seat_map_seats",
  {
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
  },
  (t) => [
    uniqueIndex("seat_map_seats_section_row_number_uq")
      .on(t.sectionId, t.rowLabel, t.seatNumber)
      .where(live(t.deletedAt)),
    index("seat_map_seats_section_idx").on(t.sectionId),
  ],
);
