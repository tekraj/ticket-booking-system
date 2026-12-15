import { char, integer, smallint, text, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import { BookingStatus, DEFAULT_CURRENCY } from "../../constants/index";
import { enumValues, id, restrict, timestamps, timestamptz } from "../columns";
import { events } from "../events/table";
import { payments } from "../payments/table";

export const bookingsColumns = {
  id: id(),
  reference: text("reference").notNull(),
  eventId: uuid("event_id")
    .notNull()
    .references((): AnyPgColumn => events.id, restrict),
  userId: uuid("user_id").notNull(),
  buyerName: text("buyer_name").notNull(),
  buyerEmail: text("buyer_email").notNull(),
  status: text("status", { enum: enumValues(BookingStatus) })
    .notNull()
    .default(BookingStatus.Held),
  ticketCount: smallint("ticket_count").notNull(),
  amountCents: integer("amount_cents").notNull(),
  currency: char("currency", { length: 3 }).notNull().default(DEFAULT_CURRENCY),
  expiresAt: timestamptz("expires_at").notNull(),
  extensionCount: smallint("extension_count").notNull().default(0),
  activePaymentId: uuid("active_payment_id").references((): AnyPgColumn => payments.id, restrict),
  closedAt: timestamptz("closed_at"),
  ticketsSentAt: timestamptz("tickets_sent_at"),
  ...timestamps(),
};
