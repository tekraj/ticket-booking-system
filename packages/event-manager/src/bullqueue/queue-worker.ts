import { Worker, type Job } from "bullmq";
import { redisConfig, type ScheduledEvent } from "./bullqueue";
import { SCHEDULED_EVENT_QUEUE } from "./constants";

export type ScheduledEventHandler = (event: ScheduledEvent) => Promise<void>;
export type ScheduledEventConsumer = {
  close(): Promise<void>;
};

export function consumeScheduledEvents(handler: ScheduledEventHandler): ScheduledEventConsumer {
  const worker = new Worker<ScheduledEvent, void, string>(
    SCHEDULED_EVENT_QUEUE,
    async (job: Job<ScheduledEvent>) => handler(job.data),
    { connection: redisConfig },
  );
  worker.on("error", (error) => {
    console.error("Scheduled event worker error", error);
  });
  worker.on("failed", (job, error) => {
    console.error("Scheduled event failed", {
      jobId: job?.id,
      eventName: job?.data.eventName,
      error,
    });
  });
  return worker;
}
