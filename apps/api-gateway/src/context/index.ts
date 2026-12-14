import type { CreateHTTPContextOptions } from "@trpc/server/adapters/standalone";
import { getAdminUser } from "../api/admin/queries";
import { getWebUser } from "../api/user/mutations";
import type { Context } from "../types/context";

export async function createContext({ req }: CreateHTTPContextOptions): Promise<Context> {
  const authorization =
    typeof req.headers.authorization === "string" ? req.headers.authorization : undefined;
  const [adminUser, webUser] = await Promise.all([
    Promise.resolve(getAdminUser(authorization)),
    getWebUser(authorization),
  ]);
  return { adminUser, webUser };
}
