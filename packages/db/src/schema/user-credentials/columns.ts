import { text, uuid } from "drizzle-orm/pg-core";
import { id, restrict, timestamps, timestamptz } from "../columns";
import { users } from "../users/table";

export const userCredentialsColumns = {
  id: id(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, restrict),
  passwordHash: text("password_hash").notNull(),
  emailVerifiedAt: timestamptz("email_verified_at"),
  ...timestamps(),
};
