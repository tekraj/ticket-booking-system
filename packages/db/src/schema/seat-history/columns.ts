import { text, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import { SeatHistoryAction } from "../../constants/seat-history";
import { enumValues, id, restrict, timestamps, timestamptz } from "../columns";
import { bookings } from "../bookings/table";
import { events } from "../events/table";
import { payments } from "../payments/table";
import { tickets } from "../tickets/table";

export const seatHistoryColumns = {
  id: id(),
  eventId: uuid("event_id")
    .notNull()
    .references((): AnyPgColumn => events.id, restrict),
  bookingId: uuid("booking_id").references((): AnyPgColumn => bookings.id, restrict),
  ticketId: uuid("ticket_id").references((): AnyPgColumn => tickets.id, restrict),
  action: text("action", { enum: enumValues(SeatHistoryAction) }).notNull(),
  reason: text("reason"),
  actor: text("actor").notNull(),
  expiresAt: timestamptz("expires_at"),
  paymentId: uuid("payment_id").references((): AnyPgColumn => payments.id, restrict),
  ...timestamps(),
};
