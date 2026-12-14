import { sql } from "drizzle-orm";
import { check, index, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import { SHARD_OUTBOX_JOBS } from "../../constants/outbox.js";
import { oneOf, outboxColumns } from "../columns.js";

export const outbox = pgTable(
  "outbox",
  {
    job: text("job", { enum: SHARD_OUTBOX_JOBS }).notNull(),
    ...outboxColumns(),
  },
  (t) => [
    uniqueIndex("outbox_job_subject_uq").on(t.job, t.subjectId),
    index("outbox_unsent_idx")
      .on(t.createdAt)
      .where(sql`${t.sentAt} is null`),
    check("outbox_job_check", oneOf(t.job, SHARD_OUTBOX_JOBS)),
  ],
);
