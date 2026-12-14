import { relations } from "drizzle-orm";
import { userCredentials } from "../user-credentials/table";
import { users } from "./table";

export const usersRelations = relations(users, ({ one }) => ({
  credentials: one(userCredentials),
}));
