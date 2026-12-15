import { Centrifuge, State, type PublicationContext, type TransportEndpoint } from "centrifuge";
import { useEffect, useRef, useState } from "react";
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
 * Connects to Centrifugo with a token from `api-gateway`, subscribes to `seats:{eventId}`,
 * and invokes `onSeatChange` directly from the WebSocket publication event callback.
 */
export function useRealtimeChannel(
  eventId: string,
  onSeatChange: (change: SeatChangeMessage) => void,
) {
  const [state, setState] = useState<State>(State.Disconnected);
  const [channel, setChannel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const onSeatChangeRef = useRef(onSeatChange);
  onSeatChangeRef.current = onSeatChange;

  useEffect(() => {
    let centrifuge: Centrifuge | null = null;
    let cancelled = false;

    (async () => {
      try {
        const getConnectionToken = () => trpcClient.realtime.connectionToken.query({ eventId });
        const { token, channel: resolvedChannel } = await getConnectionToken();
        if (cancelled) return;
        setChannel(resolvedChannel);

        centrifuge = new Centrifuge(transports(), {
          token,
          ...(import.meta.env.DEV ? {} : { emulationEndpoint: `${NOTIFICATION_PATH}/emulation` }),
          getToken: async () => (await getConnectionToken()).token,
        });
        centrifuge.on("state", (ctx) => setState(ctx.newState));
        centrifuge.on("error", (ctx) => setError(ctx.error.message));

        const subscription = centrifuge.newSubscription(resolvedChannel);
        subscription.on("publication", (ctx: PublicationContext) => {
          const parsed = seatChangeSchema.safeParse(ctx.data);
          if (!parsed.success) {
            setError("Received an invalid seat update");
            return;
          }
          if (!cancelled) {
            onSeatChangeRef.current({ ...parsed.data, offset: ctx.offset });
          }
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

  return { state, channel, error };
}
