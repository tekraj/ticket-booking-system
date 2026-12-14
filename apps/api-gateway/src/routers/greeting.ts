import { z } from "zod";
import { createGreeting } from "../api/greeting/mutations";
import { getGreetingCount } from "../api/greeting/queries";
import { publicProcedure } from "../trpc";

export const helloQuery = publicProcedure.query(async () => ({
  message: "Hello from api-gateway",
  greetings: await getGreetingCount(),
}));

export const greetMutation = publicProcedure
  .input(z.object({ name: z.string().trim().min(1).max(50) }))
  .mutation(({ input }) => createGreeting(input.name));
