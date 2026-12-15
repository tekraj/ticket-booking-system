import { initTRPC, TRPCError } from "@trpc/server";
import type { Context } from "@api-gateway/types/context";

const t = initTRPC.context<Context>().create();

export const router = t.router;
export const publicProcedure = t.procedure;

const webUserMiddleware = t.middleware(({ ctx, next }) => {
  const { webUser } = ctx;
  if (!webUser) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "Sign in required" });
  }
  return next({ ctx: { ...ctx, webUser } });
});

const adminMiddleware = t.middleware(({ ctx, next }) => {
  const { adminUser } = ctx;
  if (!adminUser) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "Admin login required" });
  }
  return next({ ctx: { adminUser } });
});

export const adminProcedure = t.procedure.use(adminMiddleware);
export const webUserProcedure = t.procedure.use(webUserMiddleware);
