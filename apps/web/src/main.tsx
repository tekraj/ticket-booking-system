import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { router } from "@web/router";
import { TRPCProvider, queryClient, trpcClient } from "@web/trpc";
import { WebUserProvider } from "@web/auth/user-auth";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={trpcClient} queryClient={queryClient}>
        <WebUserProvider>
          <RouterProvider router={router} />
        </WebUserProvider>
      </TRPCProvider>
    </QueryClientProvider>
  </StrictMode>,
);
