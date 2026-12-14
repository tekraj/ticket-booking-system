import { getRouteApi, Link } from "@tanstack/react-router";
import { SeatMap } from "../components/seat-map/SeatMap";
import { SelectionSummary } from "../components/seat-map/SelectionSummary";
import { formatEventDateTime } from "../lib/format";

const route = getRouteApi("/events/$eventId");

/** Seat planning page: the venue map on the left, the fan's selection on the right. */
export function EventSeatsPage() {
  const { event, plan } = route.useLoaderData();
  const soldOut = plan.available.vip + plan.available.front + plan.available.ga === 0;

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

      {soldOut && (
        <p className="mt-6 rounded-xl border border-stone-200 bg-stone-100 px-4 py-3 text-sm text-stone-700">
          This event is sold out. Seats can come back on sale when a hold expires, so check again
          soon.
        </p>
      )}

      <div className="mt-8 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <SeatMap eventId={event.id} plan={plan} />
        <SelectionSummary eventId={event.id} plan={plan} />
      </div>
    </div>
  );
}
