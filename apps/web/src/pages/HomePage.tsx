import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { EventCard } from "../components/EventCard";
import { Pagination } from "../components/Pagination";
import { EVENTS_PAGE_SIZE, listEvents } from "../data/events";
import { formatPrice } from "../lib/format";
import { TIER_IDS, TIERS } from "../lib/tiers";

const route = getRouteApi("/");

export function HomePage() {
  const { q, page } = route.useSearch();
  const result = listEvents({ q, page });
  const first = (result.page - 1) * EVENTS_PAGE_SIZE + 1;
  const last = first + result.items.length - 1;

  return (
    <>
      <Hero />

      <section className="mx-auto max-w-6xl px-4 pb-16">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-xl font-semibold">Latest events</h2>
            <p className="mt-1 text-sm text-stone-500" aria-live="polite">
              {result.total === 0
                ? "No events found"
                : `Showing ${first}–${last} of ${result.total} event${result.total === 1 ? "" : "s"}`}
              {q && <> for “{q}”</>}
            </p>
          </div>
          <SearchBox query={q ?? ""} />
        </div>

        {result.items.length > 0 ? (
          <ul className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {result.items.map((event) => (
              <li key={event.id}>
                <EventCard event={event} />
              </li>
            ))}
          </ul>
        ) : (
          <div className="mt-6 rounded-2xl border border-dashed border-stone-300 bg-white px-6 py-16 text-center">
            <p className="font-medium">No events match “{q}”.</p>
            <p className="mt-1 text-sm text-stone-500">Try an artist, a city or a genre.</p>
            <Link
              to="/"
              className="mt-4 inline-block rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium hover:bg-stone-100"
            >
              Clear search
            </Link>
          </div>
        )}

        <Pagination page={result.page} pageCount={result.pageCount} />
      </section>
    </>
  );
}

function Hero() {
  return (
    <section className="border-b border-stone-200 bg-gradient-to-b from-rose-50 to-stone-50">
      <div className="mx-auto max-w-6xl px-4 py-12 sm:py-16">
        <p className="text-sm font-medium tracking-wide text-rose-600 uppercase">
          Concerts worldwide
        </p>
        <h1 className="mt-2 max-w-2xl text-3xl font-semibold tracking-tight sm:text-4xl">
          Find a show, pick your seats, and they're yours. No one else's.
        </h1>
        <p className="mt-4 max-w-2xl text-stone-600">
          Book concerts in any city from anywhere in the world. Choose exact seats in VIP or Front
          Row, or grab standing General Admission tickets. Seats you pick are held for you for 10
          minutes while you pay, and every ticket is sold exactly once.
        </p>
        <ul className="mt-6 flex flex-wrap gap-2 text-sm">
          {TIER_IDS.map((tier) => (
            <li
              key={tier}
              className="flex items-center gap-2 rounded-full border border-stone-200 bg-white px-3 py-1.5"
            >
              <span className={`h-2.5 w-2.5 rounded-full ${TIERS[tier].swatch}`} />
              {TIERS[tier].label}
              <span className="font-medium">{formatPrice(TIERS[tier].price)}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/**
 * Keeps its own text while typing and writes it to the URL (?q=) after a short pause,
 * so each keystroke doesn't navigate. Picks up outside URL changes, e.g. "Clear search".
 */
function SearchBox({ query }: { query: string }) {
  const navigate = useNavigate({ from: "/" });
  const [text, setText] = useState(query);
  const [syncedQuery, setSyncedQuery] = useState(query);
  if (query !== syncedQuery) {
    setSyncedQuery(query);
    setText(query);
  }

  const apply = (value: string) =>
    navigate({
      search: (prev) => ({ ...prev, q: value.trim() || undefined, page: undefined }),
      replace: true,
      resetScroll: false,
    });

  useEffect(() => {
    if (text.trim() === query) return;
    const timer = setTimeout(() => apply(text), 250);
    return () => clearTimeout(timer);
  }, [text]); // only the text drives the debounce

  return (
    <form
      role="search"
      className="relative w-full sm:w-80"
      onSubmit={(event) => {
        event.preventDefault();
        apply(text);
      }}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 20 20"
        className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-stone-400"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      >
        <circle cx="9" cy="9" r="6" />
        <path d="m14 14 4 4" strokeLinecap="round" />
      </svg>
      <input
        type="search"
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder="Search artist, city, venue or genre"
        aria-label="Search events"
        className="w-full rounded-xl border border-stone-300 bg-white py-2.5 pr-3 pl-9 text-sm outline-none placeholder:text-stone-400 focus:border-rose-400 focus:ring-2 focus:ring-rose-100"
      />
    </form>
  );
}
