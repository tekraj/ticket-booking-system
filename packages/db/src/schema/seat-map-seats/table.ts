import { index, pgTable, uniqueIndex } from "drizzle-orm/pg-core";
import { live } from "../columns";
import { seatMapSeatsColumns } from "./columns";

export const seatMapSeats = pgTable("seat_map_seats", seatMapSeatsColumns, (t) => [
  uniqueIndex("seat_map_seats_section_row_number_uq")
    .on(t.sectionId, t.rowLabel, t.seatNumber)
    .where(live(t.deletedAt)),
  index("seat_map_seats_section_idx").on(t.sectionId),
]);
