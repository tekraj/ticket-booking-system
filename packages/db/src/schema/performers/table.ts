import { pgTable, uniqueIndex } from "drizzle-orm/pg-core";
import { live } from "../columns";
import { performersColumns } from "./columns";

export const performers = pgTable("performers", performersColumns, (t) => [
  uniqueIndex("performers_slug_uq").on(t.slug).where(live(t.deletedAt)),
]);
