import { sql } from "drizzle-orm";
import { check, pgTable, uniqueIndex } from "drizzle-orm/pg-core";
import { SEAT_MAP_SECTION_KINDS } from "../../constants/seat-maps";
import { enumLiteral, live, oneOf } from "../columns";
import { seatMapSectionsColumns } from "./columns";

export const seatMapSections = pgTable("seat_map_sections", seatMapSectionsColumns, (t) => [
  uniqueIndex("seat_map_sections_map_name_uq").on(t.seatMapId, t.name).where(live(t.deletedAt)),
  check("seat_map_sections_kind_check", oneOf(t.kind, SEAT_MAP_SECTION_KINDS)),
  check(
    "seat_map_sections_capacity_check",
    sql`(${t.kind} = ${enumLiteral(SEAT_MAP_SECTION_KINDS[1])}) = (${t.capacity} is not null)`,
  ),
]);
