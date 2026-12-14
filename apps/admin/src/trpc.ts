import { createTRPCClient, httpBatchLink } from "@trpc/client";
import type { AppRouter } from "@dhoomdhaam/api-gateway/router";

export const ADMIN_SESSION_KEY = "dhoomdhaam-admin-session";

export const trpcClient = createTRPCClient<AppRouter>({
  links: [
    httpBatchLink({
      url: "/trpc",
      headers: () => {
        const token = sessionStorage.getItem(ADMIN_SESSION_KEY);
        return token ? { authorization: `Bearer ${token}` } : {};
      },
    }),
  ],
});
