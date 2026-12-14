import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import type { z } from "zod";
import { paymentProviderEvents } from "./table";

export const insertPaymentProviderEventSchema = createInsertSchema(paymentProviderEvents);
export const selectPaymentProviderEventSchema = createSelectSchema(paymentProviderEvents);
export const updatePaymentProviderEventSchema = selectPaymentProviderEventSchema
  .omit({ id: true, createdAt: true, updatedAt: true, deletedAt: true })
  .partial();

export type PaymentProviderEvent = z.infer<typeof selectPaymentProviderEventSchema>;
export type NewPaymentProviderEvent = z.infer<typeof insertPaymentProviderEventSchema>;
export type UpdatePaymentProviderEvent = z.infer<typeof updatePaymentProviderEventSchema>;
