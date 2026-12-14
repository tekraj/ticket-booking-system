import { check, pgTable, smallint, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { PERFORMER_ROLES } from "../../constants/events.js";
import { id, live, oneOf, restrict, timestamps } from "../columns.js";
import { events } from "./events.js";
import { performers } from "./performers.js";

export const eventPerformers = pgTable(
  "event_performers",
  {
    id: id(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, restrict),
    performerId: uuid("performer_id")
      .notNull()
      .references(() => performers.id, restrict),
    billingOrder: smallint("billing_order").notNull(),
    role: text("role", { enum: PERFORMER_ROLES }).notNull(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("event_performers_event_performer_uq")
      .on(t.eventId, t.performerId)
      .where(live(t.deletedAt)),
    check("event_performers_role_check", oneOf(t.role, PERFORMER_ROLES)),
  ],
);
