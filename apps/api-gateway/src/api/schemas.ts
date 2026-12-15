import { z } from "zod";

export const eventIdInputSchema = z.object({ eventId: z.string().uuid() });
