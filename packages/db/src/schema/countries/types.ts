import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import type { z } from "zod";
import { countries } from "./table";

export const insertCountrySchema = createInsertSchema(countries);
export const selectCountrySchema = createSelectSchema(countries);
export const updateCountrySchema = selectCountrySchema
  .omit({ id: true, createdAt: true, updatedAt: true, deletedAt: true })
  .partial();

export type Country = z.infer<typeof selectCountrySchema>;
export type NewCountry = z.infer<typeof insertCountrySchema>;
export type UpdateCountry = z.infer<typeof updateCountrySchema>;
