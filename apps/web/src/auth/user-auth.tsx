import {
  createContext,
  useContext,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { releaseInputSchema } from "@dhoomdhaam/types";
import type { WebUser } from "@web/types/users";
import { clearWebUserToken, getWebUserToken, setWebUserToken } from "@web/auth/token";
import { useSelectionStore } from "@web/stores/selection-store";
import { trpcClient } from "@web/trpc";

type UserAuthContextValue = {
  user: WebUser | null;
  ready: boolean;
  busy: boolean;
  error: string | null;
  login: (name: string) => Promise<void>;
  logout: () => Promise<void>;
};

const UserAuthContext = createContext<UserAuthContextValue | null>(null);

function updateSelectionOwner(userId: string): void {
  const selection = useSelectionStore.getState();
  if (selection.ownerUserId !== userId) selection.clearAll();
  useSelectionStore.getState().setOwnerUserId(userId);
}

function isUnauthorized(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("data" in error)) return false;
  const data = error.data;
  return (
    typeof data === "object" && data !== null && "code" in data && data.code === "UNAUTHORIZED"
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "The request failed. Please try again.";
}

export function WebUserProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<WebUser | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const token = getWebUserToken();
    if (!token) {
      setReady(true);
      return;
    }

    let active = true;
    void trpcClient.webUser.me
      .query()
      .then((currentUser) => {
        if (!active) return;
        updateSelectionOwner(currentUser.id);
        setUser(currentUser);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        if (isUnauthorized(cause)) {
          clearWebUserToken();
          useSelectionStore.getState().clearAll();
        } else {
          setError(`Could not restore your sign-in: ${errorMessage(cause)}`);
        }
      })
      .finally(() => {
        if (active) setReady(true);
      });

    return () => {
      active = false;
    };
  }, []);

  async function login(name: string): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const result = await trpcClient.webUser.login.mutate({ name });
      setWebUserToken(result.token);
      updateSelectionOwner(result.user.id);
      setUser(result.user);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function logout(): Promise<void> {
    setBusy(true);
    setError(null);
    const activeHolds = Object.entries(useSelectionStore.getState().byEvent).flatMap(
      ([eventId, selection]) => (selection.holdId ? [{ eventId, holdId: selection.holdId }] : []),
    );
    const releaseResults = await Promise.allSettled(
      activeHolds.map(async ({ eventId, holdId }) =>
        trpcClient.booking.release.mutate(await releaseInputSchema.parseAsync({ eventId, holdId })),
      ),
    );

    try {
      await trpcClient.webUser.logout.mutate();
      clearWebUserToken();
      useSelectionStore.getState().clearAll();
      setUser(null);
      if (releaseResults.some((result) => result.status === "rejected")) {
        setError("You are signed out, but some ticket holds may remain until they expire.");
      }
    } catch (cause) {
      setError(`Could not sign out: ${errorMessage(cause)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <UserAuthContext.Provider value={{ user, ready, busy, error, login, logout }}>
      {children}
    </UserAuthContext.Provider>
  );
}

export function useWebUserAuth(): UserAuthContextValue {
  const context = useContext(UserAuthContext);
  if (!context) throw new Error("useWebUserAuth must be used within WebUserProvider");
  return context;
}

export function WebUserLoginModal() {
  const { busy, error, login } = useWebUserAuth();
  const [name, setName] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    await login(name);
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-stone-950/50 p-4">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="web-user-login-title"
        className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
      >
        <p className="text-sm font-medium text-rose-600">Welcome to Dhoomdhaam</p>
        <h1 id="web-user-login-title" className="mt-1 text-2xl font-semibold">
          What should we call you?
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-stone-600">
          We use your name to find your tickets when you return. This prototype does not verify
          names, so anyone who enters the same name can access that account.
        </p>
        <form onSubmit={submit} className="mt-5 space-y-3">
          <label className="block text-sm font-medium">
            Your name
            <input
              autoFocus
              required
              autoComplete="name"
              minLength={2}
              maxLength={80}
              value={name}
              onChange={(event) => setName(event.target.value)}
              className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal"
            />
          </label>
          {error && (
            <p role="alert" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={busy}
            className="w-full cursor-pointer rounded-xl bg-rose-600 px-4 py-3 text-sm font-semibold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:bg-stone-300"
          >
            {busy ? "Signing in…" : "Continue"}
          </button>
        </form>
      </section>
    </div>
  );
}
