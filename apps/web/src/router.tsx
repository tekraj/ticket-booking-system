import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  notFound,
} from "@tanstack/react-router";
import { NotFoundPage, RootLayout } from "./components/layout";
import { getEvent } from "./data/events";
import { getSeatPlan } from "./data/seat-plan";
import { HomePage } from "./pages/HomePage";

/** Search params of the home page; both are optional and kept in the URL so results can be shared. */
export type EventsSearch = { q?: string; page?: number };

const rootRoute = createRootRoute({
  component: RootLayout,
  notFoundComponent: () => <NotFoundPage />,
});

const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  validateSearch: (search: Record<string, unknown>): EventsSearch => {
    // The router parses values as JSON, so a numeric query such as "2027" arrives as a number.
    const q = typeof search.q === "string" || typeof search.q === "number" ? String(search.q) : "";
    const page = Number(search.page);
    return {
      q: q || undefined,
      page: Number.isInteger(page) && page > 1 ? page : undefined,
    };
  },
  component: HomePage,
});

const eventSeatsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/events/$eventId",
  // Static data for now; later this loads the event and its seat plan from the api-gateway.
  loader: ({ params }) => {
    const event = getEvent(params.eventId);
    if (!event) throw notFound();
    return { event, plan: getSeatPlan(event) };
  },
  // Pages other than the home page load on demand, in their own chunks.
  component: lazyRouteComponent(() => import("./pages/EventSeatsPage"), "EventSeatsPage"),
  notFoundComponent: () => (
    <NotFoundPage message="This event doesn't exist or is no longer listed." />
  ),
});

const contactRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/contact",
  component: lazyRouteComponent(() => import("./pages/ContactPage"), "ContactPage"),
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
