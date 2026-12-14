import { smallint, text, uuid } from "drizzle-orm/pg-core";
import { PERFORMER_ROLES } from "../../constants/events";
import { id, restrict, timestamps } from "../columns";
import { events } from "../events/table";
import { performers } from "../performers/table";

export const eventPerformersColumns = {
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
};
