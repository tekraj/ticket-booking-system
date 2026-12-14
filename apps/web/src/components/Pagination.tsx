import { Link } from "@tanstack/react-router";

/** Page links for the home page; the page number lives in the URL (?page=). */
export function Pagination({ page, pageCount }: { page: number; pageCount: number }) {
  if (pageCount <= 1) return null;

  const base = "grid h-9 min-w-9 place-items-center rounded-lg px-3 text-sm";
  const idle = `${base} border border-stone-200 bg-white hover:bg-stone-100`;
  const disabled = `${base} border border-stone-200 text-stone-300`;
  const toPage = (target: number) => (target === 1 ? undefined : target);

  return (
    <nav
      aria-label="Pagination"
      className="mt-10 flex flex-wrap items-center justify-center gap-1.5"
    >
      {page > 1 ? (
        <Link
          from="/"
          to="/"
          search={(prev) => ({ ...prev, page: toPage(page - 1) })}
          className={idle}
        >
          ← Previous
        </Link>
      ) : (
        <span className={disabled}>← Previous</span>
      )}

      {pageItems(page, pageCount).map((item, index) =>
        item === "gap" ? (
          <span key={`gap-${index}`} className="px-1 text-stone-400">
            …
          </span>
        ) : (
          <Link
            key={item}
            from="/"
            to="/"
            search={(prev) => ({ ...prev, page: toPage(item) })}
            aria-current={item === page ? "page" : undefined}
            className={item === page ? `${base} bg-stone-900 font-medium text-white` : idle}
          >
            {item}
          </Link>
        ),
      )}

      {page < pageCount ? (
        <Link
          from="/"
          to="/"
          search={(prev) => ({ ...prev, page: toPage(page + 1) })}
          className={idle}
        >
          Next →
        </Link>
      ) : (
        <span className={disabled}>Next →</span>
      )}
    </nav>
  );
}

/** First, last, and the pages around the current one, with gaps: 1 … 4 5 6 … 12. */
function pageItems(page: number, pageCount: number): (number | "gap")[] {
  const pages = [...new Set([1, page - 1, page, page + 1, pageCount])]
    .filter((p) => p >= 1 && p <= pageCount)
    .sort((a, b) => a - b);
  return pages.flatMap((p, i) => {
    const previous = pages[i - 1];
    return previous !== undefined && p - previous > 1 ? ["gap" as const, p] : [p];
  });
}
