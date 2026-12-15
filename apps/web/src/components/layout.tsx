import { Link, Outlet } from "@tanstack/react-router";
import { WebUserLoginModal, useWebUserAuth } from "@web/auth/user-auth";

/** Header and footer shared by every page; the routed page renders in between. */
export function RootLayout() {
  const { ready, user, error } = useWebUserAuth();
  return (
    <div className="flex min-h-screen flex-col">
      <Header />
      <main className="flex-1">
        {!ready ? (
          <p className="mx-auto max-w-6xl px-4 py-16 text-center text-sm text-stone-500">
            Restoring your sign-in…
          </p>
        ) : user ? (
          <Outlet />
        ) : (
          <WebUserLoginModal />
        )}
        {error && user && (
          <p role="alert" className="mx-auto mt-3 max-w-6xl px-4 text-sm text-amber-800">
            {error}
          </p>
        )}
      </main>
      <Footer />
    </div>
  );
}

function Header() {
  const { user, busy, logout } = useWebUserAuth();
  return (
    <header className="sticky top-0 z-20 border-b border-stone-200 bg-white/85 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
        <Link to="/" className="flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-rose-500 to-orange-400 text-lg font-bold text-white">
            ध
          </span>
          <span className="text-lg font-semibold tracking-tight">Dhoomdhaam</span>
        </Link>

        <nav className="flex items-center gap-1 text-sm">
          <Link
            to="/"
            className="rounded-lg px-3 py-2 text-stone-600 hover:bg-stone-100 hover:text-stone-900"
            activeProps={{ className: "font-medium text-stone-900" }}
            activeOptions={{ exact: true, includeSearch: false }}
          >
            Events
          </Link>
          <Link
            to="/contact"
            className="rounded-lg px-3 py-2 text-stone-600 hover:bg-stone-100 hover:text-stone-900"
            activeProps={{ className: "font-medium text-stone-900" }}
          >
            Contact
          </Link>
          <a
            href="/admin/"
            className="rounded-lg px-3 py-2 text-stone-600 hover:bg-stone-100 hover:text-stone-900"
          >
            Admin
          </a>
          {user && (
            <span className="ml-2 flex items-center gap-2 rounded-full border border-stone-200 py-1 pr-3 pl-3 text-stone-600">
              <span>{user.name}</span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void logout()}
                className="cursor-pointer font-medium text-rose-700 hover:text-rose-900 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy ? "…" : "Log out"}
              </button>
            </span>
          )}
        </nav>
      </div>
    </header>
  );
}

function Footer() {
  return (
    <footer className="border-t border-stone-200 bg-white">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-6 text-sm text-stone-500 sm:flex-row sm:items-center sm:justify-between">
        <p>
          <span className="font-medium text-stone-700">Dhoomdhaam</span> · Concert tickets for fans
          everywhere. Every seat is sold exactly once.
        </p>
        <p className="flex items-center gap-3">
          <Link to="/contact" className="hover:text-stone-800">
            Contact us
          </Link>
          <span>All prices in USD · © {new Date().getFullYear()} Dhoomdhaam</span>
        </p>
      </div>
    </footer>
  );
}

export function NotFoundPage({ message = "We couldn't find that page." }: { message?: string }) {
  return (
    <div className="mx-auto max-w-md px-4 py-24 text-center">
      <p className="text-sm font-medium text-rose-600">404</p>
      <h1 className="mt-2 text-2xl font-semibold">Nothing here</h1>
      <p className="mt-2 text-stone-600">{message}</p>
      <Link
        to="/"
        className="mt-6 inline-block rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700"
      >
        Browse events
      </Link>
    </div>
  );
}
