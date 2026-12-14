import { relations } from "drizzle-orm";
import { eventPerformers } from "../event-performers/table";
import { performers } from "./table";

export const performersRelations = relations(performers, ({ many }) => ({
  events: many(eventPerformers),
}));
