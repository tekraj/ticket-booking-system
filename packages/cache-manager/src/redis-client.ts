import { createClient } from "redis";

import { env } from "./env.js";

export type RedisClientType = ReturnType<typeof createClient>;
let client: RedisClientType | undefined;

export const redisClient = async (): Promise<RedisClientType> => {
  if (client) {
    return client;
  }

  const redisHost = env.REDIS_URL;
  if (!redisHost) {
    throw new Error("Redis host and port are required");
  }

  const isCluster = redisHost.includes("cluster") || redisHost.includes("cache.amazonaws.com");
  client = createClient({
    url: redisHost,
    socket: {
      reconnectStrategy: (retries) => {
        const delay = Math.min(retries * 100, 5000);
        console.warn(`Redis reconnecting (attempt ${retries}) after ${delay}ms`);
        return delay;
      },
      connectTimeout: 10000,
      keepAlive: 30000,
      noDelay: true,
    },
    ...(isCluster
      ? {
          enableOfflineQueue: false,
          maxRetriesPerRequest: 3,
          retryStrategy: (times: number) => {
            const delay = Math.min(times * 200, 2000);
            return delay;
          },
        }
      : {}),
  });

  client.on("error", (err: Error) => {
    console.error("Redis client error", err);
  });

  client.on("reconnecting", () => {
    console.warn("Redis client reconnecting");
  });

  try {
    await client.connect();
    return client;
  } catch (error) {
    client = undefined;
    throw error;
  }
};
