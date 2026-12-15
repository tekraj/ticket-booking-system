import { boolean, text } from "drizzle-orm/pg-core";
import { UserRole } from "../../constants/users";
import { enumValues, id, timestamps, timestamptz } from "../columns";

export const usersColumns = {
  id: id(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  phone: text("phone"),
  smsOptIn: boolean("sms_opt_in").notNull().default(false),
  role: text("role", { enum: enumValues(UserRole) })
    .notNull()
    .default(UserRole.Fan),
  tokensValidAfter: timestamptz("tokens_valid_after").notNull().defaultNow(),
  ...timestamps(),
};
