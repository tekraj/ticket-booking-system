import { useState, type FormEvent } from "react";
import { useWebUserAuth } from "@web/auth/user-auth";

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
        <form onSubmit={(event) => void submit(event)} className="mt-5 space-y-3">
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
