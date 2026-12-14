import { count } from "drizzle-orm";
import { z } from "zod";
import { db, greetings } from "@repo/db";
import { createConnectionToken, publish } from "./realtime.js";
import { publicProcedure, router } from "./trpc.js";

/** Users are mocked for now: every browser connects as the same demo fan. */
const DEMO_FAN_ID = "demo-fan";

/** A public channel in the `seats` namespace (see compose/centrifugo/config.json). */
const DEMO_CHANNEL = "seats:demo-event";

const realtimeRouter = router({
  connectionToken: publicProcedure.query(() => ({
    ...createConnectionToken(DEMO_FAN_ID),
    channel: DEMO_CHANNEL,
  })),

  send: publicProcedure
    .input(z.object({ text: z.string().trim().min(1).max(200) }))
    .mutation(async ({ input }) => {
      const message = { text: input.text, sentAt: new Date().toISOString() };
      const streamEntryId = await publish(DEMO_CHANNEL, message);
      return { channel: DEMO_CHANNEL, streamEntryId, message };
    }),
});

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
      if (!greeting) {
        throw new Error("Greeting insert did not return a row");
      }
      return greeting;
    }),

  realtime: realtimeRouter,
});

export type AppRouter = typeof appRouter;
