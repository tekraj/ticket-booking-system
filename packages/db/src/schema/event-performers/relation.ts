import { relations } from "drizzle-orm";
import { events } from "../events/table";
import { performers } from "../performers/table";
import { eventPerformers } from "./table";

export const eventPerformersRelations = relations(eventPerformers, ({ one }) => ({
  event: one(events, { fields: [eventPerformers.eventId], references: [events.id] }),
  performer: one(performers, {
    fields: [eventPerformers.performerId],
    references: [performers.id],
  }),
}));
