import { uuid } from "drizzle-orm/pg-core";
import { id, imageColumns, restrict, timestamps } from "../columns";
import { venues } from "../venues/table";

export const venueImagesColumns = {
  id: id(),
  venueId: uuid("venue_id")
    .notNull()
    .references(() => venues.id, restrict),
  ...imageColumns(),
  ...timestamps(),
};
