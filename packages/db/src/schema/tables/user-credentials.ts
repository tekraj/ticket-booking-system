import { pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, restrict, timestamps, timestamptz } from "../columns.js";
import { users } from "./users.js";

export const userCredentials = pgTable(
  "user_credentials",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, restrict),
    passwordHash: text("password_hash").notNull(),
    emailVerifiedAt: timestamptz("email_verified_at"),
    ...timestamps(),
  },
  (t) => [uniqueIndex("user_credentials_user_uq").on(t.userId)],
);
