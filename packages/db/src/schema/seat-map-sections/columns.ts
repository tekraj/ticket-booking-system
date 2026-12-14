import { integer, jsonb, smallint, text, uuid } from "drizzle-orm/pg-core";
import { SEAT_MAP_SECTION_KINDS, type Point } from "../../constants/seat-maps";
import { id, restrict, timestamps } from "../columns";
import { seatMaps } from "../seat-maps/table";

export const seatMapSectionsColumns = {
  id: id(),
  seatMapId: uuid("seat_map_id")
    .notNull()
    .references(() => seatMaps.id, restrict),
  name: text("name").notNull(),
  kind: text("kind", { enum: SEAT_MAP_SECTION_KINDS }).notNull(),
  capacity: integer("capacity"),
  outline: jsonb("outline").$type<Point[]>().notNull(),
  sortOrder: smallint("sort_order").notNull().default(0),
  ...timestamps(),
};
