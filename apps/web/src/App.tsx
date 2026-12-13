import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useRealtimeChannel } from "./realtime";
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

      <RealtimeDemo />
    </main>
  );
}

/** Sends a message through the api-gateway → Redis Stream → Centrifugo, and shows it arriving. */
function RealtimeDemo() {
  const trpc = useTRPC();
  const { state, channel, messages, error } = useRealtimeChannel();
  const send = useMutation(trpc.realtime.send.mutationOptions({ onSuccess: () => setText("") }));
  const [text, setText] = useState("");

  return (
    <section className="space-y-3 border-t pt-6">
      <h2 className="font-bold">Realtime</h2>
      <p>
        Centrifugo: <strong>{state}</strong>
        {channel && <> · channel {channel}</>}
      </p>
      {error && <p className="text-red-600">{error}</p>}

      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          send.mutate({ text });
        }}
      >
        <input
          className="flex-1 border px-2 py-1"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Message to every open tab"
        />
        <button className="border px-3 py-1" disabled={send.isPending || !text.trim()}>
          Send
        </button>
      </form>
      {send.error && <p className="text-red-600">{send.error.message}</p>}

      <ul className="space-y-1">
        {messages.map((message) => (
          <li key={`${message.offset ?? ""}-${message.sentAt}`}>
            <span className="text-gray-500">{new Date(message.sentAt).toLocaleTimeString()}</span>{" "}
            {message.text}
          </li>
        ))}
      </ul>
    </section>
  );
}
