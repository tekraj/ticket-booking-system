import { useState } from "react";
import type { Seat, SeatPlan } from "../../data/seat-plan";
import { formatPrice } from "../../lib/format";
import { MAX_TICKETS_PER_EVENT, TIERS, type SeatedTierId } from "../../lib/tiers";
import { ticketCount, useEventSelection, useSelectionStore } from "../../stores/selection-store";

type Line = { key: string; label: string; detail?: string; quantity: number; amount: number };

/** The fan's picks for this event, the total in USD, and the reserve button. */
export function SelectionSummary({ eventId, plan }: { eventId: string; plan: SeatPlan }) {
  const selection = useEventSelection(eventId);
  const clear = useSelectionStore((state) => state.clear);
  const [notice, setNotice] = useState<string>();

  const seats = selection.seatIds
    .map((id) => plan.seatsById.get(id))
    .filter((seat): seat is Seat => seat !== undefined)
    .sort((a, b) => a.row.localeCompare(b.row) || a.number - b.number);

  const lines: Line[] = (["vip", "front"] as SeatedTierId[]).flatMap((tier) => {
    const picked = seats.filter((seat) => seat.tier === tier);
    if (picked.length === 0) return [];
    return [
      {
        key: tier,
        label: TIERS[tier].label,
        detail: picked.map((seat) => `${seat.row}${seat.number}`).join(", "),
        quantity: picked.length,
        amount: picked.length * TIERS[tier].price,
      },
    ];
  });
  if (selection.gaQuantity > 0) {
    lines.push({
      key: "ga",
      label: TIERS.ga.label,
      detail: "Standing",
      quantity: selection.gaQuantity,
      amount: selection.gaQuantity * TIERS.ga.price,
    });
  }

  const count = ticketCount(selection);
  const total = lines.reduce((sum, line) => sum + line.amount, 0);

  return (
    <aside className="rounded-2xl border border-stone-200 bg-white p-5 lg:sticky lg:top-20">
      <div className="flex items-baseline justify-between">
        <h2 className="font-semibold">Your tickets</h2>
        <span className="text-sm text-stone-500 tabular-nums">
          {count} / {MAX_TICKETS_PER_EVENT}
        </span>
      </div>

      {lines.length === 0 ? (
        <p className="mt-4 text-sm text-stone-500">
          Pick seats on the map, or add standing tickets on the General Admission floor.
        </p>
      ) : (
        <ul className="mt-4 divide-y divide-stone-100">
          {lines.map((line) => (
            <li key={line.key} className="flex justify-between gap-3 py-2.5 text-sm">
              <div>
                <p className="font-medium">
                  {line.label} × {line.quantity}
                </p>
                {line.detail && <p className="text-stone-500">{line.detail}</p>}
              </div>
              <span className="font-medium tabular-nums">{formatPrice(line.amount)}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4 flex items-baseline justify-between border-t border-stone-200 pt-4">
        <span className="text-sm text-stone-600">Total</span>
        <span className="text-xl font-semibold tabular-nums">{formatPrice(total)}</span>
      </div>

      <button
        type="button"
        disabled={count === 0}
        // Static preview: this will call the api-gateway to hold the exact tickets above.
        onClick={() =>
          setNotice(
            "Preview only: reserving will hold these tickets for 10 minutes once the booking API is connected.",
          )
        }
        className="mt-4 w-full cursor-pointer rounded-xl bg-rose-600 px-4 py-3 text-sm font-semibold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:bg-stone-200 disabled:text-stone-400"
      >
        Reserve {count > 0 ? `${count} ticket${count === 1 ? "" : "s"}` : "tickets"}
      </button>
      {count > 0 && (
        <button
          type="button"
          onClick={() => {
            clear(eventId);
            setNotice(undefined);
          }}
          className="mt-2 w-full cursor-pointer rounded-xl px-4 py-2 text-sm text-stone-500 hover:bg-stone-100 hover:text-stone-800"
        >
          Clear selection
        </button>
      )}

      {notice && (
        <p role="status" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          {notice}
        </p>
      )}

      <p className="mt-4 text-xs leading-relaxed text-stone-500">
        Up to {MAX_TICKETS_PER_EVENT} tickets per event. Reserved tickets are held for 10 minutes
        while you pay. Prices in USD.
      </p>
    </aside>
  );
}
