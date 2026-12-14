import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import type { z } from "zod";
import { userCredentials } from "./table";

export const insertUserCredentialSchema = createInsertSchema(userCredentials);
export const selectUserCredentialSchema = createSelectSchema(userCredentials);
export const updateUserCredentialSchema = selectUserCredentialSchema
  .omit({ id: true, createdAt: true, updatedAt: true, deletedAt: true })
  .partial();

export type UserCredential = z.infer<typeof selectUserCredentialSchema>;
export type NewUserCredential = z.infer<typeof insertUserCredentialSchema>;
export type UpdateUserCredential = z.infer<typeof updateUserCredentialSchema>;
