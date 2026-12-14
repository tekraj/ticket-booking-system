import { text, uuid } from "drizzle-orm/pg-core";
import { id, restrict, timestamps, timestamptz } from "../columns";
import { payments } from "../payments/table";

export const paymentProviderEventsColumns = {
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
};
