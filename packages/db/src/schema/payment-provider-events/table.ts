import { pgTable, uniqueIndex } from "drizzle-orm/pg-core";
import { paymentProviderEventsColumns } from "./columns";

export const paymentProviderEvents = pgTable(
  "payment_provider_events",
  paymentProviderEventsColumns,
  (t) => [
    uniqueIndex("payment_provider_events_provider_event_uq").on(t.provider, t.providerEventId),
  ],
);
