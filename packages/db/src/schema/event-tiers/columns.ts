import { char, integer, smallint, text, uuid } from "drizzle-orm/pg-core";
import { DEFAULT_CURRENCY } from "../../constants/payments";
import { id, restrict, timestamps } from "../columns";
import { events } from "../events/table";

export const eventTiersColumns = {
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
};
