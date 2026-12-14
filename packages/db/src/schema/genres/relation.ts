import { relations } from "drizzle-orm";
import { events } from "../events/table";
import { genres } from "./table";

export const genresRelations = relations(genres, ({ many }) => ({
  events: many(events),
}));
