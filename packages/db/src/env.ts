import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

export const env = createEnv({
  server: {
    DATABASE_WRITE_URL: z.url(),
    DATABASE_READ_URL: z.url(),
    CATALOG_DATABASE_WRITE_URL: z.url(),
    CATALOG_DATABASE_READ_URL: z.url(),
  },
  runtimeEnv: process.env,
  emptyStringAsUndefined: true,
});
