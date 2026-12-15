import { check, pgTable, uniqueIndex } from "drizzle-orm/pg-core";
import { SeatMapStatus } from "../../constants/seat-maps";
import { oneOf } from "../columns";
import { seatMapsColumns } from "./columns";

export const seatMaps = pgTable("seat_maps", seatMapsColumns, (t) => [
  uniqueIndex("seat_maps_venue_name_version_uq").on(t.venueId, t.name, t.version),
  check("seat_maps_status_check", oneOf(t.status, Object.values(SeatMapStatus))),
]);
