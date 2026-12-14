import { sql } from "drizzle-orm";
import {
  check,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { SEAT_MAP_SECTION_KINDS, type Point } from "../../constants/seat-maps.js";
import { enumLiteral, id, live, oneOf, restrict, timestamps } from "../columns.js";
import { seatMaps } from "./seat-maps.js";

export const seatMapSections = pgTable(
  "seat_map_sections",
  {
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
  },
  (t) => [
    uniqueIndex("seat_map_sections_map_name_uq").on(t.seatMapId, t.name).where(live(t.deletedAt)),
    check("seat_map_sections_kind_check", oneOf(t.kind, SEAT_MAP_SECTION_KINDS)),
    check(
      "seat_map_sections_capacity_check",
      sql`(${t.kind} = ${enumLiteral(SEAT_MAP_SECTION_KINDS[1])}) = (${t.capacity} is not null)`,
    ),
  ],
);
