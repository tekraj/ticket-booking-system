import { publishScheduledEvent } from "../bullqueue/bullqueue";
import { publisherClient } from "./redis-client";

export const publishEvent = async <TPayload>(
  eventName: string,
  payload: TPayload,
  scheduleTimestamp?: number,
  idempotencyKey?: string,
) => {
  if (scheduleTimestamp === undefined) {
    const publisher = await publisherClient();
    const message = JSON.stringify(payload);
    if (message === undefined) {
      throw new Error("Event payload cannot be serialized as JSON");
    }
    await publisher.publish(eventName, message);
    return;
  }

  await publishScheduledEvent(
    { eventName, payload, scheduledAt: scheduleTimestamp },
    idempotencyKey,
  );
};
