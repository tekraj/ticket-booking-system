import { text } from "drizzle-orm/pg-core";
import { id, timestamps } from "../columns";

export const performersColumns = {
  id: id(),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  bio: text("bio").notNull().default(""),
  imageKey: text("image_key"),
  ...timestamps(),
};
