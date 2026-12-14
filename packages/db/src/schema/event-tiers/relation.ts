import { relations } from "drizzle-orm";
import { events } from "../events/table";
import { tickets } from "../tickets/table";
import { eventTiers } from "./table";

export const eventTiersRelations = relations(eventTiers, ({ one, many }) => ({
  event: one(events, { fields: [eventTiers.eventId], references: [events.id] }),
  tickets: many(tickets),
}));
