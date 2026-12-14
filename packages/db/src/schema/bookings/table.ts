import { sql } from "drizzle-orm";
import { check, index, pgTable, uniqueIndex } from "drizzle-orm/pg-core";
import { BOOKING_STATUSES, MAX_HOLD_EXTENSIONS, MAX_TICKETS_PER_FAN } from "../../constants/index";
import { enumLiteral, literal, oneOf } from "../columns";
import { bookingsColumns } from "./columns";

export const bookings = pgTable("bookings", bookingsColumns, (t) => [
  uniqueIndex("bookings_reference_uq").on(t.reference),
  uniqueIndex("bookings_one_held_per_fan_uq")
    .on(t.eventId, t.userId)
    .where(sql`${t.status} = ${enumLiteral(BOOKING_STATUSES[0])}`),
  index("bookings_held_expiry_idx")
    .on(t.expiresAt)
    .where(sql`${t.status} = ${enumLiteral(BOOKING_STATUSES[0])}`),
  index("bookings_my_bookings_idx")
    .on(t.userId, t.createdAt.desc())
    .where(sql`${t.status} = ${enumLiteral(BOOKING_STATUSES[1])}`),
  check("bookings_status_check", oneOf(t.status, BOOKING_STATUSES)),
  check(
    "bookings_ticket_count_check",
    sql`${t.ticketCount} between 1 and ${literal(MAX_TICKETS_PER_FAN)}`,
  ),
  check(
    "bookings_extension_count_check",
    sql`${t.extensionCount} between 0 and ${literal(MAX_HOLD_EXTENSIONS)}`,
  ),
]);
