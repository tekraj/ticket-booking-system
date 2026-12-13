import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";
import { dbEnv } from "@repo/db";

export const env = createEnv({
  extends: [dbEnv],
  server: {
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(4000),
  },
  runtimeEnv: process.env,
  emptyStringAsUndefined: true,
});
