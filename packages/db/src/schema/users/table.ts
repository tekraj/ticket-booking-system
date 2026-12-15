import { sql } from "drizzle-orm";
import { check, pgTable, uniqueIndex } from "drizzle-orm/pg-core";
import { UserRole } from "../../constants/users";
import { live, oneOf } from "../columns";
import { usersColumns } from "./columns";

export const users = pgTable("users", usersColumns, (t) => [
  uniqueIndex("users_email_uq").on(t.email).where(live(t.deletedAt)),
  uniqueIndex("users_phone_uq")
    .on(t.phone)
    .where(sql`${t.phone} is not null and ${t.deletedAt} is null`),
  check("users_role_check", oneOf(t.role, Object.values(UserRole))),
]);
