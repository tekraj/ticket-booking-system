import { sql } from "drizzle-orm";
import { check, pgTable, uniqueIndex } from "drizzle-orm/pg-core";
import { live } from "../columns";
import { eventTiersColumns } from "./columns";

export const eventTiers = pgTable("event_tiers", eventTiersColumns, (t) => [
  uniqueIndex("event_tiers_event_name_uq").on(t.eventId, t.name).where(live(t.deletedAt)),
  check("event_tiers_price_check", sql`${t.priceCents} >= 0`),
]);
