import type { AdminUser } from "./admin";
import type { WebUser } from "@dhoomdhaam/types";

export type Context = { adminUser: AdminUser | null; webUser: WebUser | null };
