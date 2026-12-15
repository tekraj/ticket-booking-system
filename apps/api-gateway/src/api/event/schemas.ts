import { z } from "zod";

export const listEventsInputSchema = z.object({
  q: z.string().trim().max(120).optional(),
  page: z.number().int().min(1).default(1),
});

export type ListEventsInput = z.infer<typeof listEventsInputSchema>;
