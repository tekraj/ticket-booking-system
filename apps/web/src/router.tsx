import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  notFound,
} from "@tanstack/react-router";
import { TRPCClientError } from "@trpc/client";
import { NotFoundPage } from "@web/components/layout/NotFoundPage";
import { RootLayout } from "@web/components/layout/RootLayout";
import { getUserFacingErrorMessage } from "@web/lib/error-message";
import { HomePage } from "@web/pages/HomePage";
import { trpcClient } from "@web/trpc";

/** Search params of the home page; both are optional and kept in the URL so results can be shared. */
export type EventsSearch = { q?: string; page?: number };

const rootRoute = createRootRoute({
  component: RootLayout,
  notFoundComponent: () => <NotFoundPage />,
  errorComponent: ({ error }) => (
    <main className="mx-auto max-w-xl px-4 py-24 text-center">
      <h1 className="text-2xl font-semibold">We couldn’t load this page</h1>
      <p role="alert" className="mt-2 text-stone-600">
        {getUserFacingErrorMessage(error)}
      </p>
    </main>
  ),
});

const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  validateSearch: (search): EventsSearch => {
    // The router parses values as JSON, so a numeric query such as "2027" arrives as a number.
    const q = typeof search.q === "string" || typeof search.q === "number" ? String(search.q) : "";
    const page = Number(search.page);
    return {
      q: q || undefined,
      page: Number.isInteger(page) && page > 1 ? page : undefined,
    };
  },
  loaderDeps: ({ search }) => ({ q: search.q, page: search.page }),
  loader: ({ deps }) => trpcClient.catalog.listEvents.query({ q: deps.q, page: deps.page ?? 1 }),
  component: HomePage,
});

const eventSeatsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/events/$eventId",
  loader: async ({ params }) => {
    try {
      return await trpcClient.catalog.eventDetails.query({ eventId: params.eventId });
    } catch (error) {
      if (error instanceof TRPCClientError && error.data?.code === "NOT_FOUND") throw notFound();
      throw error;
    }
  },
  // Pages other than the home page load on demand, in their own chunks.
  component: lazyRouteComponent(() => import("@web/pages/EventSeatsPage"), "EventSeatsPage"),
  notFoundComponent: () => (
    <NotFoundPage message="This event doesn't exist or is no longer listed." />
  ),
});

const contactRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/contact",
  component: lazyRouteComponent(() => import("@web/pages/ContactPage"), "ContactPage"),
});

const routeTree = rootRoute.addChildren([homeRoute, eventSeatsRoute, contactRoute]);

export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
  scrollRestoration: true,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
