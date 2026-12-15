import { z } from "zod";
import { createGreeting } from "@api-gateway/api/greeting/mutations";
import { getGreetingCount } from "@api-gateway/api/greeting/queries";
import { publicProcedure } from "@api-gateway/trpc";

export const helloQuery = publicProcedure.query(async () => ({
  message: "Hello from api-gateway",
  greetings: await getGreetingCount(),
}));

export const greetMutation = publicProcedure
  .input(z.object({ name: z.string().trim().min(1).max(50) }))
  .mutation(({ input }) => createGreeting(input.name));
