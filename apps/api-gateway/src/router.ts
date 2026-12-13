import { count } from "drizzle-orm";
import { z } from "zod";
import { db, greetings } from "@repo/db";
import { publicProcedure, router } from "./trpc.js";

export const appRouter = router({
  hello: publicProcedure.query(async () => {
    const [result] = await db.select({ count: count() }).from(greetings);
    return { message: "Hello from api-gateway", greetings: result?.count ?? 0 };
  }),

  greet: publicProcedure
    .input(z.object({ name: z.string().trim().min(1).max(50) }))
    .mutation(async ({ input }) => {
      const [greeting] = await db
        .insert(greetings)
        .values({ message: `Hello, ${input.name}!` })
        .returning({ id: greetings.id, message: greetings.message });
      return greeting!;
    }),
});

export type AppRouter = typeof appRouter;
