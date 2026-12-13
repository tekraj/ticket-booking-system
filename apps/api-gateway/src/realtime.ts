import { createHmac } from "node:crypto";
import { Redis } from "ioredis";
import { env } from "./env.js";

/** Connection tokens live this long; the Centrifugo SDK asks for a new one before expiry. */
const CONNECTION_TOKEN_TTL_SECONDS = 10 * 60;

/** Bound the stream so entries Centrifugo has already consumed don't pile up. */
const STREAM_MAX_LENGTH = 10_000;

const redis = new Redis(env.REDIS_URL, { lazyConnect: true });

function base64Url(value: string | Buffer): string {
  return Buffer.from(value).toString("base64url");
}

/**
 * Signs a Centrifugo connection token (HS256 JWT). Centrifugo checks it with the
 * same secret, without calling back to the api-gateway.
 */
export function createConnectionToken(userId: string): { token: string; expiresAt: number } {
  const expiresAt = Math.floor(Date.now() / 1000) + CONNECTION_TOKEN_TTL_SECONDS;
  const header = base64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const claims = base64Url(JSON.stringify({ sub: userId, exp: expiresAt }));
  const signature = createHmac("sha256", env.CENTRIFUGO_TOKEN_HMAC_SECRET_KEY)
    .update(`${header}.${claims}`)
    .digest("base64url");
  return { token: `${header}.${claims}.${signature}`, expiresAt };
}

/**
 * Publishes to a Centrifugo channel through a Redis Stream. Centrifugo's
 * `redis_stream` consumer reads each entry and runs it as a server API command:
 * `method` names the command and `payload` holds its JSON request.
 */
export async function publish(channel: string, data: unknown): Promise<string> {
  const entryId = await redis.xadd(
    env.CENTRIFUGO_STREAM,
    "MAXLEN",
    "~",
    STREAM_MAX_LENGTH,
    "*",
    "method",
    "publish",
    "payload",
    JSON.stringify({ channel, data }),
  );
  if (!entryId) throw new Error("Redis did not accept the stream entry");
  return entryId;
}
