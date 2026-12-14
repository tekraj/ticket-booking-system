import { uuid } from "drizzle-orm/pg-core";
import { id, imageColumns, restrict, timestamps } from "../columns";
import { events } from "../events/table";

export const eventImagesColumns = {
  id: id(),
  eventId: uuid("event_id")
    .notNull()
    .references(() => events.id, restrict),
  ...imageColumns(),
  ...timestamps(),
};
