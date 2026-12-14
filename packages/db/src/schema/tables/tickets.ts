import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgTable,
  text,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { TICKET_STATUSES } from "../../constants/events.js";
import { enumLiteral, id, oneOf, restrict, timestamps } from "../columns.js";
import { bookings } from "./bookings.js";
import { events } from "./events.js";
import { eventTiers } from "./event-tiers.js";
import { seatMapSeats } from "./seat-map-seats.js";
import { seatMapSections } from "./seat-map-sections.js";

export const tickets = pgTable(
  "tickets",
  {
    id: id(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, restrict),
    tierId: uuid("tier_id").references(() => eventTiers.id, restrict),
    sectionId: uuid("section_id")
      .notNull()
      .references(() => seatMapSections.id, restrict),
    seatId: uuid("seat_id").references(() => seatMapSeats.id, restrict),
    status: text("status", { enum: TICKET_STATUSES }).notNull().default(TICKET_STATUSES[0]),
    bookingId: uuid("booking_id").references((): AnyPgColumn => bookings.id, restrict),
    ...timestamps(),
  },
  (t) => [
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
  ],
);
