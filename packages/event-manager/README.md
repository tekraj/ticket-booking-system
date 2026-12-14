# Event Manager

Reusable event publication and consumption for the platform. The API gateway uses Redis Streams for Centrifugo publications, Redis Pub/Sub for immediate messages, and a provider-neutral API for scheduled events. BullMQ is the current scheduled-event provider; the gateway and worker depend only on the event-manager methods, so the provider can be replaced centrally.

## Redis Pub/Sub

Payload contracts belong to the consuming application or its shared types package.

```ts
import { publishEvent, subscribeEvent } from "@dhoomdhaam/event-manager";

type BookingEvent = { eventId: string; status: "held" | "sold" };
const eventName = "booking.updated";

await publishEvent<BookingEvent>(eventName, {
  eventId: "event-id",
  status: "held",
});

await subscribeEvent<BookingEvent>(eventName, async (event) => {
  console.log(event.eventId, event.status);
});
```

## Scheduled events

Pass a timestamp in milliseconds to `publishEvent` to enqueue an event for later delivery. The optional idempotency key prevents duplicate scheduled jobs when a producer retries. Consumers register with the generic `consumeScheduledEvents` method.

```ts
const expiresAtMs = Date.now() + 10 * 60_000;

await publishEvent(
  "ticket.hold.expire",
  { eventId: "event-id", holdId: "hold-id", expiresAtMs },
  expiresAtMs,
  "hold-id:expiry-time",
);

consumeScheduledEvents(async (event) => {
  if (event.eventName === "ticket.hold.expire") {
    // Validate and process the event payload.
  }
});
```

## Redis Streams for Centrifugo

`publishRedisStreamEvent` appends a Centrifugo `publish` command to the configured stream. The stream entry contains `method=publish` and a JSON `payload` with the target channel and data. `maxLength` bounds retained entries.

```ts
import { publishRedisStreamEvent } from "@dhoomdhaam/event-manager/redis/stream-publisher";

await publishRedisStreamEvent(
  process.env.CENTRIFUGO_STREAM ?? "centrifugo:publications",
  "seats:event-id",
  { eventId: "event-id", ticketIds: ["ticket-id"], status: "held" },
);
```
