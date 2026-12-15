import { Outlet } from "@tanstack/react-router";
import { useWebUserAuth } from "@web/auth/user-auth";
import { WebUserLoginModal } from "@web/components/auth/WebUserLoginModal";
import { Footer } from "@web/components/layout/Footer";
import { Header } from "@web/components/layout/Header";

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
