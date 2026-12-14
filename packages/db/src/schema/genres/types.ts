import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import type { z } from "zod";
import { genres } from "./table";

export const insertGenreSchema = createInsertSchema(genres);
export const selectGenreSchema = createSelectSchema(genres);
export const updateGenreSchema = selectGenreSchema
  .omit({ id: true, createdAt: true, updatedAt: true, deletedAt: true })
  .partial();

export type Genre = z.infer<typeof selectGenreSchema>;
export type NewGenre = z.infer<typeof insertGenreSchema>;
export type UpdateGenre = z.infer<typeof updateGenreSchema>;
