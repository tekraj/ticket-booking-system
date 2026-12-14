import { text } from "drizzle-orm/pg-core";
import { SHARD_OUTBOX_JOBS } from "../../constants/outbox";
import { outboxColumns as sharedOutboxColumns } from "../columns";

export const outboxColumns = {
  job: text("job", { enum: SHARD_OUTBOX_JOBS }).notNull(),
  ...sharedOutboxColumns(),
};
