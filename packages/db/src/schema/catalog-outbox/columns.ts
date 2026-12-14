import { text } from "drizzle-orm/pg-core";
import { CATALOG_OUTBOX_JOBS } from "../../constants/outbox";
import { outboxColumns } from "../columns";

export const catalogOutboxColumns = {
  job: text("job", { enum: CATALOG_OUTBOX_JOBS }).notNull(),
  ...outboxColumns(),
};
