import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import type { z } from "zod";
import { greetings } from "./table";

export const insertGreetingSchema = createInsertSchema(greetings);
export const selectGreetingSchema = createSelectSchema(greetings);
export const updateGreetingSchema = selectGreetingSchema
  .omit({ id: true, createdAt: true })
  .partial();

export type Greeting = z.infer<typeof selectGreetingSchema>;
export type NewGreeting = z.infer<typeof insertGreetingSchema>;
export type UpdateGreeting = z.infer<typeof updateGreetingSchema>;
