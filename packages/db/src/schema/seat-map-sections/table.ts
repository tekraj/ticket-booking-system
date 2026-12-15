import { sql } from "drizzle-orm";
import { check, pgTable, uniqueIndex } from "drizzle-orm/pg-core";
import { SeatMapSectionKind } from "../../constants/seat-maps";
import { enumLiteral, live, oneOf } from "../columns";
import { seatMapSectionsColumns } from "./columns";

export const seatMapSections = pgTable("seat_map_sections", seatMapSectionsColumns, (t) => [
  uniqueIndex("seat_map_sections_map_name_uq").on(t.seatMapId, t.name).where(live(t.deletedAt)),
  check("seat_map_sections_kind_check", oneOf(t.kind, Object.values(SeatMapSectionKind))),
  check(
    "seat_map_sections_capacity_check",
    sql`(${t.kind} = ${enumLiteral(SeatMapSectionKind.Standing)}) = (${t.capacity} is not null)`,
  ),
]);
