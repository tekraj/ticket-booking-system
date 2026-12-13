import { Centrifuge, State, type PublicationContext, type TransportEndpoint } from "centrifuge";
import { useEffect, useState } from "react";
import { trpcClient } from "./trpc";

export type RealtimeMessage = { text: string; sentAt: string; offset?: number };

/**
 * Centrifugo is reached on the app's own origin under /notification: the nginx
 * service (compose) and the Vite dev server proxy it to Centrifugo.
 */
const NOTIFICATION_PATH = "/notification";

/** WebSocket first, then HTTP-streaming and SSE as fallbacks. */
function transports(): TransportEndpoint[] {
  const { protocol, host } = window.location;
  const wsProtocol = protocol === "https:" ? "wss:" : "ws:";
  const base = `${host}${NOTIFICATION_PATH}/connection`;
  return [
    { transport: "websocket", endpoint: `${wsProtocol}//${base}/websocket` },
    { transport: "http_stream", endpoint: `${protocol}//${base}/http_stream` },
    { transport: "sse", endpoint: `${protocol}//${base}/sse` },
  ];
}

/**
 * Connects to Centrifugo with a token from the api-gateway, subscribes to the
 * channel the api-gateway names, and collects every publication on it.
 */
export function useRealtimeChannel() {
  const [state, setState] = useState<State>(State.Disconnected);
  const [channel, setChannel] = useState<string | null>(null);
  const [messages, setMessages] = useState<RealtimeMessage[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let centrifuge: Centrifuge | null = null;
    let cancelled = false;

    (async () => {
      try {
        const { token, channel } = await trpcClient.realtime.connectionToken.query();
        if (cancelled) return;
        setChannel(channel);

        centrifuge = new Centrifuge(transports(), {
          token,
          emulationEndpoint: `${NOTIFICATION_PATH}/emulation`,
          // Called only when the token expires; the api-gateway signs a fresh one.
          getToken: async () => (await trpcClient.realtime.connectionToken.query()).token,
        });
        centrifuge.on("state", (ctx) => setState(ctx.newState));
        centrifuge.on("error", (ctx) => setError(ctx.error.message));

        const subscription = centrifuge.newSubscription(channel);
        subscription.on("publication", (ctx: PublicationContext) => {
          const data = ctx.data as Omit<RealtimeMessage, "offset">;
          setMessages((previous) => [...previous, { ...data, offset: ctx.offset }]);
        });
        subscription.subscribe();
        centrifuge.connect();
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
      }
    })();

    return () => {
      cancelled = true;
      centrifuge?.disconnect();
    };
  }, []);

  return { state, channel, messages, error };
}
