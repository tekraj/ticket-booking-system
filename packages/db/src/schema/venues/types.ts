import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import type { z } from "zod";
import { venues } from "./table";

export const insertVenueSchema = createInsertSchema(venues);
export const selectVenueSchema = createSelectSchema(venues);
export const updateVenueSchema = selectVenueSchema
  .omit({ id: true, createdAt: true, updatedAt: true, deletedAt: true })
  .partial();

export type Venue = z.infer<typeof selectVenueSchema>;
export type NewVenue = z.infer<typeof insertVenueSchema>;
export type UpdateVenue = z.infer<typeof updateVenueSchema>;
