import { createHash } from "node:crypto";
import type { ConnectionOptions } from "bullmq";
import { Queue } from "bullmq";
import { env } from "../env.js";
import { SCHEDULED_EVENT_QUEUE } from "./constants";

export type ScheduledEvent = {
  eventName: string;
  payload: unknown;
  scheduledAt: number;
};

const redisUrl = new URL(env.REDIS_URL);
export const redisConfig: ConnectionOptions = {
  host: redisUrl.hostname,
  port: Number(redisUrl.port || (redisUrl.protocol === "rediss:" ? 6380 : 6379)),
  maxRetriesPerRequest: null,
  ...(redisUrl.username ? { username: decodeURIComponent(redisUrl.username) } : {}),
  ...(redisUrl.password ? { password: decodeURIComponent(redisUrl.password) } : {}),
  ...(redisUrl.pathname.length > 1 ? { db: Number(redisUrl.pathname.slice(1)) } : {}),
  ...(redisUrl.protocol === "rediss:" ? { tls: {} } : {}),
};

let eventQueue: Queue<ScheduledEvent> | undefined;

function getEventQueue(): Queue<ScheduledEvent> {
  eventQueue ??= new Queue<ScheduledEvent>(SCHEDULED_EVENT_QUEUE, {
    connection: redisConfig,
  });
  return eventQueue;
}

export async function publishScheduledEvent(
  event: ScheduledEvent,
  idempotencyKey?: string,
): Promise<string> {
  const serializedEvent = JSON.stringify(event);
  if (serializedEvent === undefined) {
    throw new Error("Scheduled event cannot be serialized as JSON");
  }
  const jobId = createHash("sha256")
    .update(`${event.eventName}:${idempotencyKey ?? serializedEvent}`)
    .digest("hex");
  const job = await getEventQueue().add(event.eventName, event, {
    jobId,
    delay: Math.max(0, event.scheduledAt - Date.now()),
    attempts: 5,
    backoff: { type: "exponential", delay: 1_000 },
    removeOnComplete: true,
    removeOnFail: { count: 1_000 },
  });
  if (!job.id) throw new Error("BullMQ did not return a scheduled event job ID");
  return job.id;
}

export async function closeScheduledEventPublisher(): Promise<void> {
  await eventQueue?.close();
  eventQueue = undefined;
}
