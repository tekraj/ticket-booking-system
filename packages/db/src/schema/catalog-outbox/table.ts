import { sql } from "drizzle-orm";
import { check, index, pgTable, uniqueIndex } from "drizzle-orm/pg-core";
import { CatalogOutboxJob } from "../../constants/outbox";
import { oneOf } from "../columns";
import { catalogOutboxColumns } from "./columns";

export const catalogOutbox = pgTable("outbox", catalogOutboxColumns, (t) => [
  uniqueIndex("outbox_job_subject_unsent_uq")
    .on(t.job, t.subjectId)
    .where(sql`${t.sentAt} is null`),
  index("outbox_unsent_idx")
    .on(t.createdAt)
    .where(sql`${t.sentAt} is null`),
  check("outbox_job_check", oneOf(t.job, Object.values(CatalogOutboxJob))),
]);
