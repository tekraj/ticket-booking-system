import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  redirect,
  useNavigate,
} from "@tanstack/react-router";
import { AdminEventsPage } from "@admini/pages/AdminEventsPage";
import { AdminLoginPage } from "@admini/pages/AdminLoginPage";
import { ADMIN_SESSION_KEY } from "@admini/trpc";

function AdminLayout() {
  const navigate = useNavigate();
  return (
    <div className="min-h-screen">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-4">
          <div>
            <p className="text-lg font-semibold">Dhoomdhaam Admin</p>
            <p className="text-xs text-stone-500">Events and ticket inventory</p>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <a href="/" className="text-stone-600 hover:text-stone-900">
              Public site
            </a>
            <button
              type="button"
              onClick={() => {
                sessionStorage.removeItem(ADMIN_SESSION_KEY);
                void navigate({ to: "/login" });
              }}
              className="rounded-lg border border-stone-300 px-3 py-2 hover:bg-stone-100"
            >
              Log out
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-8">
        <Outlet />
      </main>
    </div>
  );
}

const rootRoute = createRootRoute({ component: AdminLayout });

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  component: AdminLoginPage,
});

const eventsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: () => {
    if (!sessionStorage.getItem(ADMIN_SESSION_KEY)) throw redirect({ to: "/login" });
  },
  component: AdminEventsPage,
});

export const router = createRouter({
  routeTree: rootRoute.addChildren([loginRoute, eventsRoute]),
  basepath: import.meta.env.BASE_URL,
  defaultPreload: "intent",
});

declare module "@tanstack/react-router" {
  // TypeScript module augmentation requires an interface.
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions
  interface Register {
    router: typeof router;
  }
}
