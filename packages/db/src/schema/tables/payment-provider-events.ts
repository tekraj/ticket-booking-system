import { pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, restrict, timestamps, timestamptz } from "../columns.js";
import { payments } from "./payments.js";

export const paymentProviderEvents = pgTable(
  "payment_provider_events",
  {
    id: id(),
    provider: text("provider").notNull(),
    providerEventId: text("provider_event_id").notNull(),
    paymentId: uuid("payment_id")
      .notNull()
      .references(() => payments.id, restrict),
    type: text("type").notNull(),
    payloadSha256: text("payload_sha256").notNull(),
    receivedAt: timestamptz("received_at").notNull().defaultNow(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("payment_provider_events_provider_event_uq").on(t.provider, t.providerEventId),
  ],
);
