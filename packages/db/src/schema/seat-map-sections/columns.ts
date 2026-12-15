import { integer, jsonb, smallint, text, uuid } from "drizzle-orm/pg-core";
import { SeatMapSectionKind } from "../../constants/seat-maps";
import { enumValues, id, restrict, timestamps } from "../columns";
import { seatMaps } from "../seat-maps/table";

type Point = { x: number; y: number };

export const seatMapSectionsColumns = {
  id: id(),
  seatMapId: uuid("seat_map_id")
    .notNull()
    .references(() => seatMaps.id, restrict),
  name: text("name").notNull(),
  kind: text("kind", { enum: enumValues(SeatMapSectionKind) }).notNull(),
  capacity: integer("capacity"),
  outline: jsonb("outline").$type<Point[]>().notNull(),
  sortOrder: smallint("sort_order").notNull().default(0),
  ...timestamps(),
};
