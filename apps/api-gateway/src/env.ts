import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";
import { dbEnv } from "@repo/db";

export const env = createEnv({
  extends: [dbEnv],
  server: {
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(4000),
    REDIS_URL: z.url(),
    CENTRIFUGO_TOKEN_HMAC_SECRET_KEY: z.string().min(16),
    CENTRIFUGO_STREAM: z.string().min(1).default("centrifugo:publications"),
  },
  runtimeEnv: process.env,
  emptyStringAsUndefined: true,
});
