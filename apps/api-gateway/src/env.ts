import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

export const env = createEnv({
  server: {
    DATABASE_WRITE_URL: z.url(),
    DATABASE_READ_URL: z.url(),
    CATALOG_DATABASE_WRITE_URL: z.url(),
    CATALOG_DATABASE_READ_URL: z.url(),
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(4000),
    REDIS_URL: z.url(),
    ADMIN_USERNAME: z.string().min(1),
    ADMIN_PASSWORD: z.string().min(12),
    WEB_USER_JWT_SECRET_KEY: z.string().min(32),
    CENTRIFUGO_TOKEN_HMAC_SECRET_KEY: z.string().min(16),
    CENTRIFUGO_STREAM: z.string().min(1).default("centrifugo:publications"),
  },
  runtimeEnv: process.env,
  emptyStringAsUndefined: true,
});
