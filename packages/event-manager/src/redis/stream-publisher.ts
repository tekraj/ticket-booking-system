import { publisherClient } from "./redis-client";

const DEFAULT_STREAM_MAX_LENGTH = 10_000;

export async function publishRedisStreamEvent<TData>(
  streamName: string,
  channel: string,
  data: TData,
  maxLength = DEFAULT_STREAM_MAX_LENGTH,
): Promise<string> {
  const publisher = await publisherClient();
  const result = await publisher.sendCommand([
    "XADD",
    streamName,
    "MAXLEN",
    "~",
    String(maxLength),
    "*",
    "method",
    "publish",
    "payload",
    JSON.stringify({ channel, data }),
  ]);
  if (typeof result !== "string") {
    throw new Error("Redis did not return a stream entry ID");
  }
  return result;
}
