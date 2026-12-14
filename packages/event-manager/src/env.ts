import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

export const env = createEnv({
  server: {
    ENV: z.enum(["dev", "staging", "demo", "production", "production-2"]).default("dev"),
    REDIS_URL: z.string().default("redis://localhost:6379"),
    SCHEDULER_LAMBDA: z.string().optional(),
    SCHEDULER_ROLE: z.string().optional(),
    TRPC_GATEWAY_URL: z.string().optional(),
  },
  runtimeEnv: {
    ENV: process.env.ENV,
    REDIS_URL: process.env.REDIS_URL,
    SCHEDULER_LAMBDA: process.env.SCHEDULER_LAMBDA,
    SCHEDULER_ROLE: process.env.SCHEDULER_ROLE,
    TRPC_GATEWAY_URL: process.env.TRPC_GATEWAY_URL,
  },
  emptyStringAsUndefined: true,
});
