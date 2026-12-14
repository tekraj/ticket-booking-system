import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import type { z } from "zod";
import { payments } from "./table";

export const insertPaymentSchema = createInsertSchema(payments);
export const selectPaymentSchema = createSelectSchema(payments);
export const updatePaymentSchema = selectPaymentSchema
  .omit({ id: true, createdAt: true, updatedAt: true, deletedAt: true })
  .partial();

export type Payment = z.infer<typeof selectPaymentSchema>;
export type NewPayment = z.infer<typeof insertPaymentSchema>;
export type UpdatePayment = z.infer<typeof updatePaymentSchema>;
