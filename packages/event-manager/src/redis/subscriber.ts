import { subscribeClient } from "./redis-client";

export const subscribeEvent = async <TPayload>(
  eventName: string,
  callback: (data: TPayload) => Promise<void> | void,
) => {
  const subscriber = await subscribeClient();
  await subscriber.subscribe(eventName, async (data: string) => {
    try {
      await callback(JSON.parse(data) as TPayload);
    } catch (error) {
      console.error("COULD NOT PROCESS EVENT ", eventName, error);
    }
  });
};

export const unsubscribeEvent = async (eventName: string) => {
  const subscriber = await subscribeClient();
  await subscriber.unsubscribe(eventName);
};
