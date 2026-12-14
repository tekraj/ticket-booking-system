import { Link } from "@tanstack/react-router";
import type { EventSummary } from "../data/events";
import { getSeatPlan, lowestAvailablePrice } from "../data/seat-plan";
import { eventDateParts, formatPrice } from "../lib/format";

export function EventCard({ event }: { event: EventSummary }) {
  const { month, day } = eventDateParts(event.startsAt, event.timeZone);
  const plan = getSeatPlan(event);
  const fromPrice = lowestAvailablePrice(plan);
  const ticketsLeft = plan.available.vip + plan.available.front + plan.available.ga;
  const sellingFast = fromPrice !== undefined && ticketsLeft < 100;

  return (
    <Link
      to="/events/$eventId"
      params={{ eventId: event.id }}
      className="group flex h-full flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white transition hover:-translate-y-0.5 hover:shadow-lg focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:outline-none"
    >
      <div
        className="relative h-36 p-3"
        style={{
          backgroundImage: `radial-gradient(circle at 80% 20%, hsl(${event.hue} 90% 70% / 0.9), transparent 55%), linear-gradient(135deg, hsl(${event.hue} 75% 45%), hsl(${(event.hue + 45) % 360} 70% 25%))`,
        }}
      >
        <span className="rounded-full bg-black/25 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-sm">
          {event.genre}
        </span>
        <div className="absolute right-3 bottom-3 rounded-xl bg-white px-2.5 py-1.5 text-center leading-none shadow">
          <div className="text-[10px] font-semibold tracking-wide text-rose-600 uppercase">
            {month}
          </div>
          <div className="mt-0.5 text-lg font-semibold">{day}</div>
        </div>
      </div>

      <div className="flex flex-1 flex-col p-4">
        <h3 className="font-semibold group-hover:text-rose-600">{event.title}</h3>
        <p className="mt-0.5 text-sm text-stone-600">{event.artist}</p>
        <p className="mt-2 text-sm text-stone-500">
          {event.venue} · {event.city}, {event.country}
        </p>

        <div className="mt-auto flex items-center justify-between pt-4 text-sm">
          {fromPrice === undefined ? (
            <span className="rounded-full bg-stone-100 px-2.5 py-1 font-medium text-stone-500">
              Sold out
            </span>
          ) : (
            <span>
              From <span className="font-semibold">{formatPrice(fromPrice)}</span>
            </span>
          )}
          {sellingFast && (
            <span className="rounded-full bg-orange-50 px-2.5 py-1 text-xs font-medium text-orange-700">
              Selling fast
            </span>
          )}
        </div>
      </div>
    </Link>
  );
}
