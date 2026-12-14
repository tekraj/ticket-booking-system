import { relations } from "drizzle-orm";
import { users } from "../users/table";
import { userCredentials } from "./table";

export const userCredentialsRelations = relations(userCredentials, ({ one }) => ({
  user: one(users, { fields: [userCredentials.userId], references: [users.id] }),
}));
