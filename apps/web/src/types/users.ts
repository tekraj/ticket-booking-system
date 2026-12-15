import { UserRole } from "@dhoomdhaam/types";

export type WebUser = {
  id: string;
  name: string;
  email: string;
  role: UserRole.User;
};
