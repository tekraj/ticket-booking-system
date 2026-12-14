import { z } from "zod";

export const webUserLoginInputSchema = z.object({
  name: z.string().trim().min(2).max(80),
});

export const webUserSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  email: z.email(),
  role: z.literal("USER"),
});

export type WebUser = z.infer<typeof webUserSchema>;
export type WebUserLoginInput = z.infer<typeof webUserLoginInputSchema>;
export type WebUserLoginResult = { token: string; user: WebUser };
