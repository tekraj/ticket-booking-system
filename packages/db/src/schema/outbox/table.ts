import { sql } from "drizzle-orm";
import { check, index, pgTable, uniqueIndex } from "drizzle-orm/pg-core";
import { ShardOutboxJob } from "../../constants/outbox";
import { oneOf } from "../columns";
import { outboxColumns } from "./columns";

export const outbox = pgTable("outbox", outboxColumns, (t) => [
  uniqueIndex("outbox_job_subject_uq").on(t.job, t.subjectId),
  index("outbox_unsent_idx")
    .on(t.createdAt)
    .where(sql`${t.sentAt} is null`),
  check("outbox_job_check", oneOf(t.job, Object.values(ShardOutboxJob))),
]);
