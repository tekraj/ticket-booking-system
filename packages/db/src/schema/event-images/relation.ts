import { relations } from "drizzle-orm";
import { events } from "../events/table";
import { eventImages } from "./table";

export const eventImagesRelations = relations(eventImages, ({ one }) => ({
  event: one(events, { fields: [eventImages.eventId], references: [events.id] }),
}));
