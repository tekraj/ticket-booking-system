import type { User } from "@dhoomdhaam/db";
import { UserRole } from "@dhoomdhaam/types";

export type WebUser = Omit<Pick<User, "id" | "name" | "email" | "role">, "role"> & {
  role: UserRole.User;
};
