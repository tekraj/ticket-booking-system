import { sql } from "drizzle-orm";
import { check, index, pgTable, text, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import { SEAT_HISTORY_ACTIONS } from "../../constants/seat-history.js";
import { id, oneOf, restrict, timestamps, timestamptz } from "../columns.js";
import { bookings } from "./bookings.js";
import { events } from "./events.js";
import { payments } from "./payments.js";
import { tickets } from "./tickets.js";

export const seatHistory = pgTable(
  "seat_history",
  {
    id: id(),
    eventId: uuid("event_id")
      .notNull()
      .references((): AnyPgColumn => events.id, restrict),
    bookingId: uuid("booking_id").references((): AnyPgColumn => bookings.id, restrict),
    ticketId: uuid("ticket_id").references((): AnyPgColumn => tickets.id, restrict),
    action: text("action", { enum: SEAT_HISTORY_ACTIONS }).notNull(),
    reason: text("reason"),
    actor: text("actor").notNull(),
    expiresAt: timestamptz("expires_at"),
    paymentId: uuid("payment_id").references((): AnyPgColumn => payments.id, restrict),
    ...timestamps(),
  },
  (t) => [
    index("seat_history_event_created_idx").on(t.eventId, t.createdAt),
    index("seat_history_booking_idx").on(t.bookingId),
    check("seat_history_action_check", oneOf(t.action, SEAT_HISTORY_ACTIONS)),
    check("seat_history_subject_check", sql`num_nonnulls(${t.bookingId}, ${t.ticketId}) = 1`),
  ],
);
