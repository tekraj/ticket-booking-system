import { sql } from "drizzle-orm";
import { check, index, pgTable } from "drizzle-orm/pg-core";
import { SeatHistoryAction } from "../../constants/seat-history";
import { oneOf } from "../columns";
import { seatHistoryColumns } from "./columns";

export const seatHistory = pgTable("seat_history", seatHistoryColumns, (t) => [
  index("seat_history_event_created_idx").on(t.eventId, t.createdAt),
  index("seat_history_booking_idx").on(t.bookingId),
  check("seat_history_action_check", oneOf(t.action, Object.values(SeatHistoryAction))),
  check("seat_history_subject_check", sql`num_nonnulls(${t.bookingId}, ${t.ticketId}) = 1`),
]);
