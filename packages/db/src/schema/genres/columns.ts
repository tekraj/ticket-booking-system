import { text } from "drizzle-orm/pg-core";
import { id, timestamps } from "../columns";

export const genresColumns = {
  id: id(),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  ...timestamps(),
};
