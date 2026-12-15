import { SeatStatus } from "@dhoomdhaam/types";
import { formatPrice } from "@web/lib/format";
import { MAX_TICKETS_PER_EVENT, TIERS } from "@web/lib/tiers";
import type { Seat } from "@web/types/events";

type SeatButtonProps = {
  seat: Seat;
  price: number;
  selected: boolean;
  owned: boolean;
  booked: boolean;
  atLimit: boolean;
  busy: boolean;
  onToggleSeat: (seatId: string) => void;
};

const SEAT_SHAPE =
  "grid h-6 w-6 place-items-center rounded-t-md rounded-b-sm border text-[10px] leading-none font-medium";

export function SeatButton({
  seat,
  price,
  selected,
  owned,
  booked,
  atLimit,
  busy,
  onToggleSeat,
}: SeatButtonProps) {
  const tier = TIERS[seat.tier];
  const name = `${tier.label}, row ${seat.row}, seat ${seat.number}`;

  if (booked || (seat.status !== SeatStatus.Available && !selected)) {
    const held = seat.status === SeatStatus.Held;
    const unavailable = seat.status === SeatStatus.Blocked;
    return (
      <span
        role="img"
        aria-label={`${name}, ${booked ? "booked by you" : held ? "held by another fan" : unavailable ? "unavailable" : "sold"}`}
        title={
          booked
            ? "Booked by you"
            : held
              ? "Held by another fan"
              : unavailable
                ? "Unavailable"
                : "Sold"
        }
        className={`${SEAT_SHAPE} ${
          booked
            ? "border-orange-600 bg-orange-400 text-white"
            : held
              ? "border-stone-300 bg-[repeating-linear-gradient(45deg,var(--color-stone-200)_0_2px,transparent_2px_4px)] text-stone-400"
              : "border-stone-300 bg-stone-300 text-stone-400"
        }`}
      >
        {booked ? seat.number : ""}
      </span>
    );
  }

  const isAvailable = seat.status === SeatStatus.Available;
  const selectable = isAvailable || owned;

  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={`${name}, ${formatPrice(price)}`}
      title={
        !selectable
          ? `${seat.status === SeatStatus.Held ? "Held by another fan" : seat.status === SeatStatus.Blocked ? "Unavailable" : "Sold"}; remove it from your selection`
          : atLimit
            ? `Limit of ${MAX_TICKETS_PER_EVENT} tickets reached`
            : `Row ${seat.row}, seat ${seat.number}`
      }
      disabled={busy || atLimit}
      onClick={() => onToggleSeat(seat.id)}
      className={`${SEAT_SHAPE} cursor-pointer transition focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 ${
        selected && selectable
          ? `${owned ? "border-orange-600 bg-orange-400 text-white shadow-sm" : tier.selected} ring-2 ring-orange-500 ring-offset-1`
          : isAvailable
            ? tier.available
            : seat.status === SeatStatus.Held
              ? "border-stone-300 bg-[repeating-linear-gradient(45deg,var(--color-stone-200)_0_2px,transparent_2px_4px)] text-stone-400"
              : "border-stone-400 bg-stone-300 text-stone-500"
      }`}
    >
      {isAvailable || owned ? seat.number : "×"}
    </button>
  );
}
