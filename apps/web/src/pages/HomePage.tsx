import { getRouteApi, Link } from "@tanstack/react-router";
import { EVENTS_PAGE_SIZE } from "@dhoomdhaam/types";
import { EventCard } from "@web/components/EventCard";
import { EventSearchBox } from "@web/components/home/EventSearchBox";
import { HeroBanner } from "@web/components/home/HeroBanner";
import { Pagination } from "@web/components/Pagination";

const route = getRouteApi("/");

export function HomePage() {
  const { q } = route.useSearch();
  const result = route.useLoaderData();
  const first = (result.page - 1) * EVENTS_PAGE_SIZE + 1;
  const last = first + result.items.length - 1;

  return (
    <>
      <HeroBanner />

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
          <EventSearchBox query={q ?? ""} />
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
