import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTRPC } from "./trpc";

export function App() {
  const trpc = useTRPC();
  const hello = useQuery(trpc.hello.queryOptions());
  const greet = useMutation(trpc.greet.mutationOptions({ onSuccess: () => hello.refetch() }));
  const [name, setName] = useState("");

  return (
    <main className="mx-auto max-w-xl space-y-6 p-6 font-mono text-sm">
      <h1 className="text-xl font-bold">Dhoomdhaam</h1>

      <pre>{JSON.stringify(hello.data ?? hello.error?.message ?? "loading...", null, 2)}</pre>

      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          greet.mutate({ name });
        }}
      >
        <input
          className="flex-1 border px-2 py-1"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Your name"
        />
        <button className="border px-3 py-1" disabled={greet.isPending}>
          Greet
        </button>
      </form>

      {greet.data && <p>{greet.data.message}</p>}
    </main>
  );
}
