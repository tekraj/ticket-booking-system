import { adminRouter } from "./admin";
import { bookingRouter } from "./booking";
import { catalogRouter } from "./catalog";
import { greetMutation, helloQuery } from "./greeting";
import { realtimeRouter } from "./realtime";
import { webUserRouter } from "./web-user";
import { router } from "../trpc";

export const appRouter = router({
  hello: helloQuery,
  greet: greetMutation,
  catalog: catalogRouter,
  booking: bookingRouter,
  admin: adminRouter,
  realtime: realtimeRouter,
  webUser: webUserRouter,
});

export type AppRouter = typeof appRouter;
