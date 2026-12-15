import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { catalogDB, catalogPrimary, users, type NewUser } from "@dhoomdhaam/db";
import { z } from "zod";
import { UserRole } from "@dhoomdhaam/types";
import { env } from "@api-gateway/env.js";
import type { WebUser } from "@api-gateway/types/web-user";

const WEB_USER_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30;
const webUserClaimsSchema = z.object({
  sub: z.string().uuid(),
  name: z.string(),
  email: z.email(),
  role: z.literal(UserRole.User),
  iat: z.number().int().positive(),
  exp: z.number().int().positive(),
  iatMs: z.number().int().positive(),
});

type WebUserClaims = z.infer<typeof webUserClaimsSchema>;

function toUsername(name: string): string {
  const canonicalName = name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  const slug = canonicalName
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, ".")
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 43);
  const suffix = createHash("sha256").update(canonicalName).digest("hex").slice(0, 16);
  return `${slug || "fan"}.${suffix}`;
}

function signWebUserToken(user: WebUser, tokensValidAfter: Date): string {
  const issuedAtMs = Math.max(Date.now(), tokensValidAfter.getTime() + 1);
  const issuedAt = Math.floor(issuedAtMs / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      iat: issuedAt,
      exp: issuedAt + WEB_USER_TOKEN_TTL_SECONDS,
      iatMs: issuedAtMs,
    } satisfies WebUserClaims),
  ).toString("base64url");
  const signature = createHmac("sha256", env.WEB_USER_JWT_SECRET_KEY)
    .update(`${header}.${payload}`)
    .digest("base64url");
  return `${header}.${payload}.${signature}`;
}

function parseWebUserToken(authorization: string | undefined): WebUserClaims | null {
  if (!authorization?.startsWith("Bearer ")) return null;
  const [header, payload, signature, extra] = authorization.slice("Bearer ".length).split(".");
  if (!header || !payload || !signature || extra !== undefined) return null;

  const expectedSignature = createHmac("sha256", env.WEB_USER_JWT_SECRET_KEY)
    .update(`${header}.${payload}`)
    .digest("base64url");
  const expectedBuffer = Buffer.from(expectedSignature);
  const signatureBuffer = Buffer.from(signature);
  if (
    expectedBuffer.length !== signatureBuffer.length ||
    !timingSafeEqual(expectedBuffer, signatureBuffer)
  ) {
    return null;
  }

  try {
    const parsedHeader = JSON.parse(Buffer.from(header, "base64url").toString("utf8")) as {
      alg?: string;
    } | null;
    if (typeof parsedHeader !== "object" || parsedHeader === null || parsedHeader.alg !== "HS256") {
      return null;
    }

    const claims = webUserClaimsSchema.safeParse(
      JSON.parse(Buffer.from(payload, "base64url").toString("utf8")),
    );
    if (!claims.success) return null;
    const now = Math.floor(Date.now() / 1000);
    if (
      claims.data.exp <= now ||
      claims.data.iat !== Math.floor(claims.data.iatMs / 1000) ||
      claims.data.iatMs > Date.now() + 1000
    ) {
      return null;
    }
    return claims.data;
  } catch {
    return null;
  }
}

/**
 * ============================================================================
 * IDENTITY VERIFICATION FLOW
 * ============================================================================
 * Verifies the fan's signed session token and checks `tokensValidAfter` on the
 * regional Identity/Catalog read replica (`catalogDB`) so sign-ins scale locally.
 */
export async function getWebUser(authorization: string | undefined): Promise<WebUser | null> {
  const claims = parseWebUserToken(authorization);
  if (!claims) return null;

  const [user] = await catalogDB
    .select({
      id: users.id,
      role: users.role,
      tokensValidAfter: users.tokensValidAfter,
    })
    .from(users)
    .where(and(eq(users.id, claims.sub), isNull(users.deletedAt)))
    .limit(1);
  if (!user || user.role !== UserRole.User || user.tokensValidAfter.getTime() >= claims.iatMs) {
    return null;
  }

  return { id: claims.sub, name: claims.name, email: claims.email, role: claims.role };
}

/**
 * Prototype name-based sign-in backed by the dedicated Catalog/Identity primary (`catalogPrimary`)
 * so auth spikes stay isolated from regional ticket write shards.
 */
export async function loginWebUser(name: string) {
  const normalizedName = name.trim().replace(/\s+/g, " ");
  const email = `${toUsername(normalizedName)}@dhoomdhaam.com`;

  const user = await catalogPrimary.transaction(async (tx) => {
    const [existing] = await tx
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        tokensValidAfter: users.tokensValidAfter,
      })
      .from(users)
      .where(and(eq(users.email, email), isNull(users.deletedAt)))
      .limit(1);
    if (existing) {
      if (existing.role !== UserRole.User) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "That name is already associated with a different account",
        });
      }
      return { ...existing, role: UserRole.User };
    }

    const newUser: NewUser = { email, name: normalizedName, role: UserRole.User };
    const [created] = await tx.insert(users).values(newUser).onConflictDoNothing().returning({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      tokensValidAfter: users.tokensValidAfter,
    });
    if (created) return { ...created, role: UserRole.User };

    const [raced] = await tx
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        tokensValidAfter: users.tokensValidAfter,
      })
      .from(users)
      .where(and(eq(users.email, email), isNull(users.deletedAt)))
      .limit(1);
    if (!raced) throw new Error("Unable to create the web user record");
    if (raced.role !== UserRole.User) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "That name is already associated with a different account",
      });
    }
    return { ...raced, role: UserRole.User };
  });

  const webUser: WebUser = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: UserRole.User,
  };
  return { user: webUser, token: signWebUserToken(webUser, user.tokensValidAfter) };
}

/** Revokes previously issued session tokens by advancing `tokensValidAfter`. */
export async function logoutWebUser(userId: string): Promise<void> {
  await catalogPrimary
    .update(users)
    .set({
      tokensValidAfter: sql`greatest(${users.tokensValidAfter}, now()) + interval '1 millisecond'`,
    })
    .where(eq(users.id, userId));
}
