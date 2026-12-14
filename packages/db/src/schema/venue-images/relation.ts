import { relations } from "drizzle-orm";
import { venues } from "../venues/table";
import { venueImages } from "./table";

export const venueImagesRelations = relations(venueImages, ({ one }) => ({
  venue: one(venues, { fields: [venueImages.venueId], references: [venues.id] }),
}));
