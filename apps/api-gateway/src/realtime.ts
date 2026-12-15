import { createHmac } from "node:crypto";
import { publishRedisStreamEvent } from "@dhoomdhaam/event-manager/redis/stream-publisher";
import type { HoldStatus } from "@dhoomdhaam/types";
import { CONNECTION_TOKEN_TTL_SECONDS } from "@api-gateway/constants/realtime";
import { env } from "@api-gateway/env.js";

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

export function createEventConnectionToken(
  eventId: string,
  userId: string,
): {
  token: string;
  expiresAt: number;
  channel: string;
} {
  return {
    ...createConnectionToken(userId),
    channel: `seats:${eventId}`,
  };
}

/**
 * Publishes to a Centrifugo channel through a Redis Stream. Centrifugo's
 * `redis_stream` consumer reads each entry and runs it as a server API command:
 * `method` names the command and `payload` holds its JSON request.
 */
export async function publish<TData>(channel: string, data: TData): Promise<string> {
  return publishRedisStreamEvent(env.CENTRIFUGO_STREAM, channel, data);
}

export async function publishSeatChange(
  eventId: string,
  ticketIds: string[],
  status: HoldStatus,
  expiresAtMs?: number,
): Promise<string> {
  return publish(`seats:${eventId}`, {
    eventId,
    ticketIds,
    status,
    ...(expiresAtMs === undefined ? {} : { expiresAtMs }),
  });
}
