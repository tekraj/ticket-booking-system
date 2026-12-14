import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import type { z } from "zod";
import { venueImages } from "./table";

export const insertVenueImageSchema = createInsertSchema(venueImages);
export const selectVenueImageSchema = createSelectSchema(venueImages);
export const updateVenueImageSchema = selectVenueImageSchema
  .omit({ id: true, createdAt: true, updatedAt: true, deletedAt: true })
  .partial();

export type VenueImage = z.infer<typeof selectVenueImageSchema>;
export type NewVenueImage = z.infer<typeof insertVenueImageSchema>;
export type UpdateVenueImage = z.infer<typeof updateVenueImageSchema>;
