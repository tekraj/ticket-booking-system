import { boolean, text } from "drizzle-orm/pg-core";
import { USER_ROLES } from "../../constants/users";
import { id, timestamps, timestamptz } from "../columns";

export const usersColumns = {
  id: id(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  phone: text("phone"),
  smsOptIn: boolean("sms_opt_in").notNull().default(false),
  role: text("role", { enum: USER_ROLES }).notNull().default(USER_ROLES[0]),
  tokensValidAfter: timestamptz("tokens_valid_after").notNull().defaultNow(),
  ...timestamps(),
};
