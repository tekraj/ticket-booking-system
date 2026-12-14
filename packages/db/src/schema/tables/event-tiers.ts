import { sql } from "drizzle-orm";
import {
  char,
  check,
  integer,
  pgTable,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { DEFAULT_CURRENCY } from "../../constants/payments.js";
import { id, live, restrict, timestamps } from "../columns.js";
import { events } from "./events.js";

export const eventTiers = pgTable(
  "event_tiers",
  {
    id: id(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, restrict),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    color: text("color").notNull(),
    priceCents: integer("price_cents").notNull(),
    currency: char("currency", { length: 3 }).notNull().default(DEFAULT_CURRENCY),
    capacity: integer("capacity"),
    sortOrder: smallint("sort_order").notNull().default(0),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("event_tiers_event_name_uq").on(t.eventId, t.name).where(live(t.deletedAt)),
    check("event_tiers_price_check", sql`${t.priceCents} >= 0`),
  ],
);
