import { pgTable, uniqueIndex } from "drizzle-orm/pg-core";
import { live } from "../columns";
import { genresColumns } from "./columns";

export const genres = pgTable("genres", genresColumns, (t) => [
  uniqueIndex("genres_slug_uq").on(t.slug).where(live(t.deletedAt)),
]);
