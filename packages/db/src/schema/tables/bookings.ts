import { sql } from "drizzle-orm";
import {
  char,
  check,
  index,
  integer,
  pgTable,
  smallint,
  text,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import {
  BOOKING_STATUSES,
  DEFAULT_CURRENCY,
  MAX_HOLD_EXTENSIONS,
  MAX_TICKETS_PER_FAN,
} from "../../constants/index.js";
import { enumLiteral, id, literal, oneOf, restrict, timestamps, timestamptz } from "../columns.js";
import { events } from "./events.js";
import { payments } from "./payments.js";
import { tickets } from "./tickets.js";

export const bookings = pgTable(
  "bookings",
  {
    id: id(),
    reference: text("reference").notNull(),
    eventId: uuid("event_id")
      .notNull()
      .references((): AnyPgColumn => events.id, restrict),
    userId: uuid("user_id").notNull(),
    buyerName: text("buyer_name").notNull(),
    buyerEmail: text("buyer_email").notNull(),
    status: text("status", { enum: BOOKING_STATUSES }).notNull().default(BOOKING_STATUSES[0]),
    ticketCount: smallint("ticket_count").notNull(),
    amountCents: integer("amount_cents").notNull(),
    currency: char("currency", { length: 3 }).notNull().default(DEFAULT_CURRENCY),
    expiresAt: timestamptz("expires_at").notNull(),
    extensionCount: smallint("extension_count").notNull().default(0),
    activePaymentId: uuid("active_payment_id").references((): AnyPgColumn => payments.id, restrict),
    closedAt: timestamptz("closed_at"),
    ticketsSentAt: timestamptz("tickets_sent_at"),
    ...timestamps(),
  },
  (t) => [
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
  ],
);
