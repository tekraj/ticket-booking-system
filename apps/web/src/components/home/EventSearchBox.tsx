import { useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";

type EventSearchBoxProps = {
  query: string;
};

/**
 * Keeps its own text while typing and writes it to the URL (?q=) after a short debounce
 * directly inside the `onChange` / `onSubmit` event handlers (no `useEffect`).
 */
export function EventSearchBox({ query }: EventSearchBoxProps) {
  const navigate = useNavigate({ from: "/" });
  const [text, setText] = useState(query);
  const [syncedQuery, setSyncedQuery] = useState(query);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  if (query !== syncedQuery) {
    setSyncedQuery(query);
    setText(query);
  }

  function applySearch(value: string): void {
    void navigate({
      search: (prev) => ({ ...prev, q: value.trim() || undefined, page: undefined }),
      replace: true,
      resetScroll: false,
    });
  }

  function handleChange(value: string): void {
    setText(value);
    clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => applySearch(value), 250);
  }

  return (
    <form
      role="search"
      className="relative w-full sm:w-80"
      onSubmit={(event) => {
        event.preventDefault();
        clearTimeout(debounceTimerRef.current);
        applySearch(text);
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
        onChange={(event) => handleChange(event.target.value)}
        placeholder="Search artist, city, venue or genre"
        aria-label="Search events"
        className="w-full rounded-xl border border-stone-300 bg-white py-2.5 pr-3 pl-9 text-sm outline-none placeholder:text-stone-400 focus:border-rose-400 focus:ring-2 focus:ring-rose-100"
      />
    </form>
  );
}
