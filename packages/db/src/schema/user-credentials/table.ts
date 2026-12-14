import { pgTable, uniqueIndex } from "drizzle-orm/pg-core";
import { userCredentialsColumns } from "./columns";

export const userCredentials = pgTable("user_credentials", userCredentialsColumns, (t) => [
  uniqueIndex("user_credentials_user_uq").on(t.userId),
]);
