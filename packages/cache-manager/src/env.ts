import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

export const env = createEnv({
  server: {
    ENV: z.enum(["dev", "staging", "demo", "production", "production-2"]).default("dev"),
    REDIS_URL: z.string().default("redis://localhost:6379"),
  },
  runtimeEnv: {
    ENV: process.env.ENV,
    REDIS_URL: process.env.REDIS_URL,
  },
  emptyStringAsUndefined: true,
});
