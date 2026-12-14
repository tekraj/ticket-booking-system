import { sql } from "drizzle-orm";
import { boolean, check, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import { USER_ROLES } from "../../constants/users.js";
import { id, live, oneOf, timestamps, timestamptz } from "../columns.js";

export const users = pgTable(
  "users",
  {
    id: id(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    phone: text("phone"),
    smsOptIn: boolean("sms_opt_in").notNull().default(false),
    role: text("role", { enum: USER_ROLES }).notNull().default(USER_ROLES[0]),
    tokensValidAfter: timestamptz("tokens_valid_after").notNull().defaultNow(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("users_email_uq").on(t.email).where(live(t.deletedAt)),
    uniqueIndex("users_phone_uq")
      .on(t.phone)
      .where(sql`${t.phone} is not null and ${t.deletedAt} is null`),
    check("users_role_check", oneOf(t.role, USER_ROLES)),
  ],
);
