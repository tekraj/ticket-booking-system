import { Link } from "@tanstack/react-router";
import { useWebUserAuth } from "@web/auth/user-auth";

export function Header() {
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
