import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import type { z } from "zod";
import { tickets } from "./table";

export const insertTicketSchema = createInsertSchema(tickets);
export const selectTicketSchema = createSelectSchema(tickets);
export const updateTicketSchema = selectTicketSchema
  .omit({ id: true, createdAt: true, updatedAt: true, deletedAt: true })
  .partial();

export type Ticket = z.infer<typeof selectTicketSchema>;
export type NewTicket = z.infer<typeof insertTicketSchema>;
export type UpdateTicket = z.infer<typeof updateTicketSchema>;
