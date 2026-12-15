import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { HoldStatus, SeatStatus } from "@dhoomdhaam/types";
import { SelectionSummary } from "@web/components/booking/SelectionSummary";
import { SeatMap } from "@web/components/seat-map/SeatMap";
import { useCountdownNow } from "@web/hooks/useCountdownNow";
import { useEventBooking } from "@web/hooks/useEventBooking";
import { formatEventDateTime } from "@web/lib/format";
import { getUserFacingErrorMessage } from "@web/lib/error-message";
import { useRealtimeChannel } from "@web/realtime";
import { useTRPC } from "@web/trpc";
import type { HeldSeatInfo, SeatChangeMessage } from "@web/types/booking";
import { UnavailableSeatsDialog } from "@web/components/booking/UnavailableSeatsDialog";
import type { EventDetails, SeatPlan } from "@web/types/events";

const route = getRouteApi("/events/$eventId");
type LiveStatus = { status: SeatStatus; expiresAtMs?: number };

export function EventSeatsPage() {
  const { event, plan } = route.useLoaderData();
  // Keying by `event.id` resets local live statuses cleanly when navigating between events.
  return <EventSeatsView key={event.id} event={event} initialPlan={plan} />;
}

function EventSeatsView({
  event,
  initialPlan,
}: {
  event: EventDetails["event"];
  initialPlan: SeatPlan;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [liveStatuses, setLiveStatuses] = useState<Record<string, LiveStatus>>({});

  const myTicketsQuery = useQuery(trpc.booking.myTickets.queryOptions({ eventId: event.id }));
  const bookedTicketIds = myTicketsQuery.data ?? [];

  function handleSeatChange(change: SeatChangeMessage): void {
    if (change.eventId !== event.id) return;
    setLiveStatuses((current) => {
      const next = { ...current };
      for (const ticketId of change.ticketIds) {
        next[ticketId] = {
          status:
            change.status === HoldStatus.Held
              ? SeatStatus.Held
              : change.status === HoldStatus.Sold
                ? SeatStatus.Sold
                : SeatStatus.Available,
          ...(change.expiresAtMs === undefined ? {} : { expiresAtMs: change.expiresAtMs }),
        };
      }
      return next;
    });
  }

  const { error: realtimeError } = useRealtimeChannel(event.id, handleSeatChange);

  const hasTimedHolds =
    Object.keys(initialPlan.expiresAtByTicketId).length > 0 ||
    Object.values(liveStatuses).some(
      (status) => status.status === SeatStatus.Held && status.expiresAtMs !== undefined,
    );
  const now = useCountdownNow(hasTimedHolds);

  const plan = useMemo(
    () => applyLiveStatuses(initialPlan, liveStatuses, now),
    [initialPlan, liveStatuses, now],
  );

  function handlePurchased(ticketIds: string[]): void {
    queryClient.setQueryData(trpc.booking.myTickets.queryKey({ eventId: event.id }), (prev) => [
      ...new Set([...(prev ?? []), ...ticketIds]),
    ]);
  }

  function handleSeatsHeldByOthers(heldSeats: HeldSeatInfo[]): void {
    setLiveStatuses((current) => {
      const next = { ...current };
      for (const { ticketId, expiresAtMs } of heldSeats) {
        next[ticketId] = { status: SeatStatus.Held, expiresAtMs };
      }
      return next;
    });
  }

  const booking = useEventBooking({
    eventId: event.id,
    plan,
    bookedTicketCount: bookedTicketIds.length,
    onPurchased: handlePurchased,
    onSeatsHeldByOthers: handleSeatsHeldByOthers,
  });

  const soldOut = plan.available.vip + plan.available.front + plan.available.ga === 0;
  const pendingSeatConfirmation = booking.pendingSeatConfirmation;
  const unavailableSeatIds = new Set(
    pendingSeatConfirmation?.heldSeats.map((heldSeat) => heldSeat.ticketId) ?? [],
  );
  const availableSeatIds =
    pendingSeatConfirmation?.seatIds.filter((ticketId) => !unavailableSeatIds.has(ticketId)) ?? [];
  const availableTicketLabels = [
    ...availableSeatIds.map((ticketId) => {
      const seat = plan.seatsById[ticketId];
      return seat ? `${seat.row}${seat.number}` : "Selected seat";
    }),
    ...(pendingSeatConfirmation?.gaQuantity
      ? [
          `${pendingSeatConfirmation.gaQuantity} General Admission ticket${
            pendingSeatConfirmation.gaQuantity === 1 ? "" : "s"
          }`,
        ]
      : []),
  ];
  const remainingTicketCount = availableSeatIds.length + (pendingSeatConfirmation?.gaQuantity ?? 0);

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

      {myTicketsQuery.error && (
        <p role="alert" className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Could not load your booked tickets: {getUserFacingErrorMessage(myTicketsQuery.error)}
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
          plan={plan}
          selectedSeatIds={booking.heldSeatIds}
          gaQuantity={booking.gaQuantity}
          ownedTicketIds={booking.ownedTicketIds}
          bookedTicketIds={bookedTicketIds}
          remainingQuota={booking.remainingQuota}
          busy={booking.busy}
          onToggleSeat={(seatId) => void booking.handleToggleSeat(seatId)}
          onChangeGaQuantity={(quantity) => void booking.handleChangeGaQuantity(quantity)}
        />
        <SelectionSummary
          plan={plan}
          activeHold={booking.activeHold}
          isHoldExpired={booking.isHoldExpired}
          now={booking.now}
          selectedSeatIds={booking.heldSeatIds}
          gaQuantity={booking.gaQuantity}
          ownedTicketIds={booking.ownedTicketIds}
          bookedTicketCount={bookedTicketIds.length}
          busy={booking.busy}
          notice={booking.notice}
          checkoutResult={booking.checkoutResult}
          onClearSelection={booking.handleClearSelection}
          onSubmitCheckout={booking.handleCheckout}
        />
      </div>
      {pendingSeatConfirmation && (
        <UnavailableSeatsDialog
          heldSeats={pendingSeatConfirmation.heldSeats}
          seatsById={plan.seatsById}
          availableTicketLabels={availableTicketLabels}
          remainingTicketCount={remainingTicketCount}
          busy={booking.busy}
          onContinue={booking.handleContinueWithAvailableSeats}
          onCancel={booking.handleCancelSeatConfirmation}
        />
      )}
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
