import type { AdminUser } from "@api-gateway/types/admin";
import type { WebUser } from "@api-gateway/types/web-user";

export type Context = { adminUser: AdminUser | null; webUser: WebUser | null };
