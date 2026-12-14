import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

export const env = createEnv({
  server: {
    REDIS_URL: z.url(),
    CENTRIFUGO_STREAM: z.string().min(1).default("centrifugo:publications"),
  },
  runtimeEnv: process.env,
  emptyStringAsUndefined: true,
});
