import type { HeldSeatInfo } from "@web/types/booking";
import type { Seat } from "@web/types/events";

type UnavailableSeatsDialogProps = {
  heldSeats: HeldSeatInfo[];
  seatsById: Record<string, Seat>;
  availableTicketLabels: string[];
  remainingTicketCount: number;
  busy: boolean;
  onContinue: () => Promise<void>;
  onCancel: () => void;
};

export function UnavailableSeatsDialog({
  heldSeats,
  seatsById,
  availableTicketLabels,
  remainingTicketCount,
  busy,
  onContinue,
  onCancel,
}: UnavailableSeatsDialogProps) {
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-stone-950/50 p-4">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="unavailable-seats-title"
        className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
      >
        <h2 id="unavailable-seats-title" className="text-xl font-semibold">
          Some seats are no longer available
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-stone-600">
          These seats are currently held by another fan and won’t be included:
        </p>
        <ul className="mt-3 list-inside list-disc space-y-1 text-sm text-stone-700">
          {heldSeats.map(({ ticketId }) => {
            const seat = seatsById[ticketId];
            return <li key={ticketId}>{seat ? `${seat.row}${seat.number}` : "Selected seat"}</li>;
          })}
        </ul>
        {remainingTicketCount > 0 ? (
          <p className="mt-3 text-sm text-stone-600">
            The available selection is {formatTicketList(availableTicketLabels)}. Do you want to
            proceed with {formatTicketList(availableTicketLabels)}?
          </p>
        ) : (
          <p className="mt-3 text-sm text-stone-600">
            No available tickets remain in this selection. Choose another seat to continue.
          </p>
        )}
        <div className="mt-5 flex justify-end gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="cursor-pointer rounded-xl px-4 py-2 text-sm font-medium text-stone-600 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancel
          </button>
          {remainingTicketCount > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onContinue()}
              className="cursor-pointer rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:bg-stone-300"
            >
              {busy ? "Reserving…" : "Continue with available tickets"}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

function formatTicketList(labels: string[]): string {
  if (labels.length < 2) return labels[0] ?? "";
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.slice(0, -1).join(", ")}, and ${labels.at(-1)}`;
}
