import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import type { z } from "zod";
import { catalogOutbox } from "./table";

export const insertCatalogOutboxSchema = createInsertSchema(catalogOutbox);
export const selectCatalogOutboxSchema = createSelectSchema(catalogOutbox);
export const updateCatalogOutboxSchema = selectCatalogOutboxSchema
  .omit({ id: true, createdAt: true, updatedAt: true, deletedAt: true })
  .partial();

export type CatalogOutbox = z.infer<typeof selectCatalogOutboxSchema>;
export type NewCatalogOutbox = z.infer<typeof insertCatalogOutboxSchema>;
export type UpdateCatalogOutbox = z.infer<typeof updateCatalogOutboxSchema>;
