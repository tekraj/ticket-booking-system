import type { AdminLoginInput } from "@api-gateway/api/admin/schemas";
import { TRPCError } from "@trpc/server";
import { ADMIN_TOKEN_TTL_SECONDS } from "@api-gateway/constants/admin";
import { env } from "@api-gateway/env.js";
import { constantTimeEqual, createAdminSignature } from "@api-gateway/api/admin/queries";

/** Authenticates an admin operator and returns a short-lived HMAC-signed bearer token. */
export function loginAdmin(input: AdminLoginInput) {
  const validUsername = constantTimeEqual(input.username, env.ADMIN_USERNAME);
  const validPassword = constantTimeEqual(input.password, env.ADMIN_PASSWORD);
  if (!validUsername || !validPassword) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "Invalid admin username or password" });
  }

  const expiresAt = Math.floor(Date.now() / 1000) + ADMIN_TOKEN_TTL_SECONDS;
  const payload = `${env.ADMIN_USERNAME}:${expiresAt}`;
  return {
    username: input.username,
    token: `${expiresAt}.${createAdminSignature(payload)}`,
  };
}
