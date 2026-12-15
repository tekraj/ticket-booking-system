import { adminRouter } from "@api-gateway/routers/admin";
import { bookingRouter } from "@api-gateway/routers/booking";
import { catalogRouter } from "@api-gateway/routers/catalog";
import { greetMutation, helloQuery } from "@api-gateway/routers/greeting";
import { realtimeRouter } from "@api-gateway/routers/realtime";
import { webUserRouter } from "@api-gateway/routers/web-user";
import { router } from "@api-gateway/trpc";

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
