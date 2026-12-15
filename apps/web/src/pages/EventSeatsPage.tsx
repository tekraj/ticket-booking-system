import { getRouteApi, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { HoldStatus, SeatStatus } from "@dhoomdhaam/types";
import { SeatMap } from "@web/components/seat-map/SeatMap";
import { SelectionSummary } from "@web/components/seat-map/SelectionSummary";
import { formatEventDateTime } from "@web/lib/format";
import { useRealtimeChannel } from "@web/realtime";
import { useOwnedTicketIds } from "@web/stores/selection-store";
import { trpcClient } from "@web/trpc";
import type { SeatPlan } from "@web/types/events";

const route = getRouteApi("/events/$eventId");
type LiveStatus = { status: SeatStatus; expiresAtMs?: number };

export function EventSeatsPage() {
  const { event, plan: initialPlan } = route.useLoaderData();
  const { latestChange, error: realtimeError } = useRealtimeChannel(event.id);
  const [liveStatuses, setLiveStatuses] = useState<Record<string, LiveStatus>>({});
  const [now, setNow] = useState(Date.now());
  const [bookedTicketIds, setBookedTicketIds] = useState<string[]>([]);
  const [bookedTicketsError, setBookedTicketsError] = useState<string>();

  useEffect(() => {
    setLiveStatuses({});
  }, [event.id]);

  useEffect(() => {
    let active = true;
    setBookedTicketIds([]);
    setBookedTicketsError(undefined);
    void trpcClient.booking.myTickets
      .query({ eventId: event.id })
      .then((ticketIds) => {
        if (active) setBookedTicketIds(ticketIds);
      })
      .catch((cause: unknown) => {
        if (active) {
          setBookedTicketsError(
            cause instanceof Error ? cause.message : "Could not load your booked tickets.",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [event.id]);

  useEffect(() => {
    if (!latestChange || latestChange.eventId !== event.id) return;
    setLiveStatuses((current) => {
      const next = { ...current };
      for (const ticketId of latestChange.ticketIds) {
        next[ticketId] = {
          status:
            latestChange.status === HoldStatus.Held
              ? SeatStatus.Held
              : latestChange.status === HoldStatus.Sold
                ? SeatStatus.Sold
                : SeatStatus.Available,
          ...(latestChange.expiresAtMs === undefined
            ? {}
            : { expiresAtMs: latestChange.expiresAtMs }),
        };
      }
      return next;
    });
  }, [event.id, latestChange]);

  useEffect(() => {
    const hasTimedHolds =
      Object.values(initialPlan.expiresAtByTicketId).some((expiresAt) => expiresAt > now) ||
      Object.values(liveStatuses).some(
        (status) =>
          status.status === SeatStatus.Held &&
          status.expiresAtMs !== undefined &&
          status.expiresAtMs > now,
      );
    if (!hasTimedHolds) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [initialPlan.expiresAtByTicketId, liveStatuses, now]);

  const plan = useMemo(
    () => applyLiveStatuses(initialPlan, liveStatuses, now),
    [initialPlan, liveStatuses, now],
  );
  const ownedTicketIds = useOwnedTicketIds(event.id);
  const soldOut = plan.available.vip + plan.available.front + plan.available.ga === 0;
  const addBookedTickets = (ticketIds: string[]) =>
    setBookedTicketIds((current) => [...new Set([...current, ...ticketIds])]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <Link to="/" className="text-sm text-stone-500 hover:text-stone-900">
        ← All events
      </Link>

      <header className="mt-4 flex flex-col gap-1">
        <p className="text-sm font-medium text-rose-600">{event.genre}</p>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{event.title}</h1>
        <p className="text-stone-600">{event.artist}</p>
        <p className="mt-1 text-sm text-stone-500">
          {formatEventDateTime(event.startsAt, event.timeZone)} · {event.venue}, {event.city},{" "}
          {event.country}
        </p>
      </header>

      {realtimeError && (
        <p role="status" className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Live seat updates are unavailable. Ticket availability is checked when you select a seat.
        </p>
      )}

      {bookedTicketsError && (
        <p role="alert" className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Could not load your booked tickets: {bookedTicketsError}
        </p>
      )}

      {soldOut && (
        <p className="mt-6 rounded-xl border border-stone-200 bg-stone-100 px-4 py-3 text-sm text-stone-700">
          This event is sold out. Seats can come back on sale when a hold expires, so check again
          soon.
        </p>
      )}

      <div className="mt-8 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <SeatMap
          eventId={event.id}
          plan={plan}
          ownedTicketIds={ownedTicketIds}
          bookedTicketIds={bookedTicketIds}
        />
        <SelectionSummary
          eventId={event.id}
          plan={plan}
          bookedTicketCount={bookedTicketIds.length}
          onPurchased={addBookedTickets}
        />
      </div>
    </div>
  );
}

function applyLiveStatuses(
  initialPlan: SeatPlan,
  liveStatuses: Record<string, LiveStatus>,
  now: number,
): SeatPlan {
  const statusByTicketId = { ...initialPlan.statusByTicketId };
  const expiresAtByTicketId = { ...initialPlan.expiresAtByTicketId };
  for (const [ticketId, liveStatus] of Object.entries(liveStatuses)) {
    statusByTicketId[ticketId] = liveStatus.status;
    if (liveStatus.expiresAtMs === undefined) {
      delete expiresAtByTicketId[ticketId];
    } else {
      expiresAtByTicketId[ticketId] = liveStatus.expiresAtMs;
    }
  }
  for (const [ticketId, status] of Object.entries(statusByTicketId)) {
    const expiresAt = expiresAtByTicketId[ticketId];
    if (status === SeatStatus.Held && expiresAt !== undefined && expiresAt <= now) {
      statusByTicketId[ticketId] = SeatStatus.Available;
      delete expiresAtByTicketId[ticketId];
    }
  }

  const seatsById = Object.fromEntries(
    Object.entries(initialPlan.seatsById).map(([ticketId, seat]) => [
      ticketId,
      { ...seat, status: statusByTicketId[ticketId] ?? seat.status },
    ]),
  );
  const gaTicketIds = new Set(initialPlan.ga.ticketIds);
  const available: SeatPlan["available"] = { vip: 0, front: 0, ga: 0 };
  for (const [ticketId, status] of Object.entries(statusByTicketId)) {
    if (status !== SeatStatus.Available) continue;
    const seat = seatsById[ticketId];
    if (seat) available[seat.tier] += 1;
    else if (gaTicketIds.has(ticketId)) available.ga += 1;
  }
  const sections = initialPlan.sections.map((section) => ({
    ...section,
    rows: section.rows.map((row) => ({
      ...row,
      blocks: row.blocks.map((block) => block.map((seat) => seatsById[seat.id] ?? seat)),
    })),
  }));
  return {
    ...initialPlan,
    sections,
    seatsById,
    statusByTicketId,
    expiresAtByTicketId,
    available,
    ga: { ...initialPlan.ga, remaining: available.ga },
  };
}
