import { z } from "zod";

export const webUserLoginInputSchema = z.object({
  name: z.string().trim().min(2).max(80),
});
