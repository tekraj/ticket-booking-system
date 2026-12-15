import { createContext, use, useEffect, useState, type ReactNode } from "react";
import { releaseHoldInputSchema } from "@dhoomdhaam/types";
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

function isUnauthorized(error: Error | object | null | undefined): boolean {
  if (!error || typeof error !== "object" || !("data" in error)) return false;
  const data = error.data;
  return (
    typeof data === "object" && data !== null && "code" in data && data.code === "UNAUTHORIZED"
  );
}

function errorMessage(error: Error | object | null | undefined): string {
  return error instanceof Error ? error.message : "The request failed. Please try again.";
}

export function WebUserProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<WebUser | null>(null);
  const [ready, setReady] = useState(() => !getWebUserToken());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const token = getWebUserToken();
    if (!token) return;

    let active = true;
    void trpcClient.webUser.me
      .query()
      .then((currentUser) => {
        if (!active) return;
        updateSelectionOwner(currentUser.id);
        setUser(currentUser);
      })
      .catch((cause) => {
        if (!active) return;
        const errObj =
          cause instanceof Error || (typeof cause === "object" && cause !== null)
            ? cause
            : undefined;
        if (isUnauthorized(errObj)) {
          clearWebUserToken();
          useSelectionStore.getState().clearAll();
        } else {
          setError(`Could not restore your sign-in: ${errorMessage(errObj)}`);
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
      setError(errorMessage(cause instanceof Error ? cause : undefined));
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
        trpcClient.booking.releaseHold.mutate(
          await releaseHoldInputSchema.parseAsync({ eventId, holdId }),
        ),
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
      setError(`Could not sign out: ${errorMessage(cause instanceof Error ? cause : undefined)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <UserAuthContext value={{ user, ready, busy, error, login, logout }}>
      {children}
    </UserAuthContext>
  );
}

export function useWebUserAuth(): UserAuthContextValue {
  const context = use(UserAuthContext);
  if (!context) throw new Error("useWebUserAuth must be used within WebUserProvider");
  return context;
}
