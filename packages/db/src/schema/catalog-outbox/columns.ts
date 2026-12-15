import { text } from "drizzle-orm/pg-core";
import { CatalogOutboxJob } from "../../constants/outbox";
import { enumValues, outboxColumns } from "../columns";

export const catalogOutboxColumns = {
  job: text("job", { enum: enumValues(CatalogOutboxJob) }).notNull(),
  ...outboxColumns(),
};
