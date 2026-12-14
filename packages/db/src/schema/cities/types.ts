import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import type { z } from "zod";
import { cities } from "./table";

export const insertCitySchema = createInsertSchema(cities);
export const selectCitySchema = createSelectSchema(cities);
export const updateCitySchema = selectCitySchema
  .omit({ id: true, createdAt: true, updatedAt: true, deletedAt: true })
  .partial();

export type City = z.infer<typeof selectCitySchema>;
export type NewCity = z.infer<typeof insertCitySchema>;
export type UpdateCity = z.infer<typeof updateCitySchema>;
