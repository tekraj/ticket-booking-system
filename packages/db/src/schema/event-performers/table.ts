import { check, pgTable, uniqueIndex } from "drizzle-orm/pg-core";
import { PerformerRole } from "../../constants/events";
import { live, oneOf } from "../columns";
import { eventPerformersColumns } from "./columns";

export const eventPerformers = pgTable("event_performers", eventPerformersColumns, (t) => [
  uniqueIndex("event_performers_event_performer_uq")
    .on(t.eventId, t.performerId)
    .where(live(t.deletedAt)),
  check("event_performers_role_check", oneOf(t.role, Object.values(PerformerRole))),
]);
