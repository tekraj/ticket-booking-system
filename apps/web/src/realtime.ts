import { Centrifuge, State, type PublicationContext, type TransportEndpoint } from "centrifuge";
import { useEffect, useState } from "react";
import { z } from "zod";
import { HoldStatus } from "@dhoomdhaam/types";
import { trpcClient } from "@web/trpc";
import type { SeatChangeMessage } from "@web/types/booking";

const seatChangeSchema = z.object({
  eventId: z.string().uuid(),
  ticketIds: z.array(z.string().uuid()),
  status: z.enum(HoldStatus),
  expiresAtMs: z.number().int().positive().optional(),
});

/** Local development connects directly to Centrifugo; production uses nginx. */
const NOTIFICATION_PATH = "/notification";

function transports(): TransportEndpoint[] {
  if (import.meta.env.DEV) {
    return [{ transport: "websocket", endpoint: "ws://localhost:8000/connection/websocket" }];
  }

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
export function useRealtimeChannel(eventId: string) {
  const [state, setState] = useState<State>(State.Disconnected);
  const [channel, setChannel] = useState<string | null>(null);
  const [latestChange, setLatestChange] = useState<SeatChangeMessage>();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let centrifuge: Centrifuge | null = null;
    let cancelled = false;

    (async () => {
      try {
        const getConnectionToken = () => trpcClient.realtime.connectionToken.query({ eventId });
        const { token, channel } = await getConnectionToken();
        if (cancelled) return;
        setChannel(channel);

        centrifuge = new Centrifuge(transports(), {
          token,
          ...(import.meta.env.DEV ? {} : { emulationEndpoint: `${NOTIFICATION_PATH}/emulation` }),
          // Called only when the token expires; the api-gateway signs a fresh one.
          getToken: async () => (await getConnectionToken()).token,
        });
        centrifuge.on("state", (ctx) => setState(ctx.newState));
        centrifuge.on("error", (ctx) => setError(ctx.error.message));

        const subscription = centrifuge.newSubscription(channel);
        subscription.on("publication", (ctx: PublicationContext) => {
          const parsed = seatChangeSchema.safeParse(ctx.data);
          if (!parsed.success) {
            setError("Received an invalid seat update");
            return;
          }
          if (!cancelled) setLatestChange({ ...parsed.data, offset: ctx.offset });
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
  }, [eventId]);

  return { state, channel, latestChange, error };
}
