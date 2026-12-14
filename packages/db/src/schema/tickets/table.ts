import { sql } from "drizzle-orm";
import { check, index, pgTable, uniqueIndex } from "drizzle-orm/pg-core";
import { TICKET_STATUSES } from "../../constants/events";
import { enumLiteral, oneOf } from "../columns";
import { ticketsColumns } from "./columns";

export const tickets = pgTable("tickets", ticketsColumns, (t) => [
  uniqueIndex("tickets_event_seat_uq")
    .on(t.eventId, t.seatId)
    .where(sql`${t.seatId} is not null and ${t.deletedAt} is null`),
  index("tickets_event_tier_status_idx").on(t.eventId, t.tierId, t.status),
  index("tickets_ga_pool_idx")
    .on(t.tierId, t.id)
    .where(sql`${t.status} = ${enumLiteral(TICKET_STATUSES[0])} and ${t.seatId} is null`),
  index("tickets_booking_idx")
    .on(t.bookingId)
    .where(sql`${t.bookingId} is not null`),
  check("tickets_status_check", oneOf(t.status, TICKET_STATUSES)),
  check(
    "tickets_owner_check",
    sql`(${t.status} in (${enumLiteral(TICKET_STATUSES[0])}, ${enumLiteral(TICKET_STATUSES[1])})) = (${t.bookingId} is null)`,
  ),
]);
