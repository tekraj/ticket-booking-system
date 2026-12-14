import { createClient } from "redis";

import { env } from "../env.js";

export type RedisClientType = ReturnType<typeof createClient>;
let client: RedisClientType | undefined;
let publisher: RedisClientType | undefined;
let subscriber: RedisClientType | undefined;

export const redisClient = async (): Promise<RedisClientType> => {
  if (client?.isOpen) {
    return client;
  }
  const redisHost = env.REDIS_URL;

  const isCluster = redisHost.includes("cluster") || redisHost.includes("cache.amazonaws.com");

  const rClient = createClient({
    url: redisHost,
    socket: {
      reconnectStrategy: (retries) => Math.min(retries * 100, 1000),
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
  }).on("error", (err: Error) => {
    console.error("Redis Client Error:", {
      error: err.message,
      stack: err.stack,
      host: redisHost,
      timestamp: new Date().toISOString(),
    });
  });
  if (!rClient.isOpen) {
    await rClient.connect();
  }
  client = rClient;
  return client;
};

export const publisherClient = async (): Promise<RedisClientType> => {
  if (publisher?.isOpen) {
    console.info("Redis Publisher Client Created");
    return publisher;
  }
  const pubClient = await redisClient();
  if (!pubClient.isReady) {
    await pubClient.connect();
  }
  publisher = pubClient;
  return publisher;
};

export const subscribeClient = async (): Promise<RedisClientType> => {
  if (subscriber?.isOpen) {
    return subscriber;
  }
  const subClient = await redisClient();
  const subscriberRedis = subClient.duplicate();
  if (!subscriberRedis.isReady) {
    await subscriberRedis.connect();
  }
  subscriber = subscriberRedis;
  return subscriber;
};
