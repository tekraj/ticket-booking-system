import { text } from "drizzle-orm/pg-core";
import { ShardOutboxJob } from "../../constants/outbox";
import { enumValues, outboxColumns as sharedOutboxColumns } from "../columns";

export const outboxColumns = {
  job: text("job", { enum: enumValues(ShardOutboxJob) }).notNull(),
  ...sharedOutboxColumns(),
};
