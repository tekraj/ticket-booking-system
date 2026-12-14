import { sql } from "drizzle-orm";
import { check, index, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import { CATALOG_OUTBOX_JOBS } from "../../constants/outbox.js";
import { oneOf, outboxColumns } from "../columns.js";

export const catalogOutbox = pgTable(
  "outbox",
  {
    job: text("job", { enum: CATALOG_OUTBOX_JOBS }).notNull(),
    ...outboxColumns(),
  },
  (t) => [
    uniqueIndex("outbox_job_subject_unsent_uq")
      .on(t.job, t.subjectId)
      .where(sql`${t.sentAt} is null`),
    index("outbox_unsent_idx")
      .on(t.createdAt)
      .where(sql`${t.sentAt} is null`),
    check("outbox_job_check", oneOf(t.job, CATALOG_OUTBOX_JOBS)),
  ],
);
