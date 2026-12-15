import type { AdminUser } from "@api-gateway/types/admin";
import type { WebUser } from "@dhoomdhaam/types";

export type Context = { adminUser: AdminUser | null; webUser: WebUser | null };
