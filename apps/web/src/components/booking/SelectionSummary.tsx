import type { CheckoutOutcome } from "@dhoomdhaam/types";
import { SeatStatus } from "@dhoomdhaam/types";
import { useWebUserAuth } from "@web/auth/user-auth";
import { BookingNotice } from "@web/components/booking/BookingNotice";
import { CheckoutForm } from "@web/components/booking/CheckoutForm";
import { HoldStatusBanner } from "@web/components/booking/HoldStatusBanner";
import {
  SelectedTicketList,
  type TicketSummaryLine,
} from "@web/components/booking/SelectedTicketList";
import { formatPrice } from "@web/lib/format";
import { MAX_TICKETS_PER_EVENT, TierId, TIERS, type SeatedTierId } from "@web/lib/tiers";
import type { CheckoutResult, ReservationResult } from "@web/types/booking";
import type { Seat, SeatPlan } from "@web/types/events";

type SelectionSummaryProps = {
  plan: SeatPlan;
  activeHold?: ReservationResult;
  isHoldExpired: boolean;
  now: number;
  selectedSeatIds: string[];
  gaQuantity: number;
  ownedTicketIds: string[];
  bookedTicketCount: number;
  busy: boolean;
  notice?: string;
  checkoutResult?: CheckoutResult;
  onClearSelection: () => Promise<void>;
  onSubmitCheckout: (outcome: CheckoutOutcome) => Promise<void>;
};

export function SelectionSummary({
  plan,
  activeHold,
  isHoldExpired,
  now,
  selectedSeatIds,
  gaQuantity,
  ownedTicketIds,
  bookedTicketCount,
  busy,
  notice,
  checkoutResult,
  onClearSelection,
  onSubmitCheckout,
}: SelectionSummaryProps) {
  const { user } = useWebUserAuth();

  const seats = selectedSeatIds
    .map((id) => plan.seatsById[id])
    .filter((seat): seat is Seat => seat !== undefined)
    .sort((left, right) => left.row.localeCompare(right.row) || left.number - right.number);

  const lines: TicketSummaryLine[] = ([TierId.Vip, TierId.Front] as SeatedTierId[]).flatMap(
    (tier) => {
      const picked = seats.filter((seat) => seat.tier === tier);
      if (picked.length === 0) return [];
      return [
        {
          key: tier,
          label: TIERS[tier].label,
          detail: picked.map((seat) => `${seat.row}${seat.number}`).join(", "),
          quantity: picked.length,
          amount: picked.length * plan.prices[tier],
          unavailable: picked.some(
            (seat) =>
              seat.status !== SeatStatus.Available &&
              !(seat.status === SeatStatus.Held && ownedTicketIds.includes(seat.id)),
          ),
        },
      ];
    },
  );

  if (gaQuantity > 0) {
    const ownGaCount = plan.ga.ticketIds.filter((ticketId) =>
      ownedTicketIds.includes(ticketId),
    ).length;
    lines.push({
      key: "ga",
      label: TIERS.ga.label,
      detail: "Standing",
      quantity: gaQuantity,
      amount: gaQuantity * plan.prices.ga,
      unavailable: gaQuantity > plan.ga.remaining + ownGaCount,
    });
  }

  const count = selectedSeatIds.length + gaQuantity;
  const total = lines.reduce((sum, line) => sum + line.amount, 0);
  const remainingMs = activeHold ? Math.max(0, activeHold.expiresAtMs - now) : 0;
  const canCheckout =
    Boolean(activeHold) &&
    count > 0 &&
    remainingMs > 0 &&
    !lines.some((line) => line.unavailable) &&
    !busy;
  const effectiveNotice =
    notice ??
    (isHoldExpired ? "Your ticket hold expired. Select tickets again to continue." : undefined);

  return (
    <aside className="rounded-2xl border border-stone-200 bg-white p-5 lg:sticky lg:top-20">
      <div className="flex items-baseline justify-between">
        <h2 className="font-semibold">Your tickets</h2>
        <span className="text-sm text-stone-500 tabular-nums">
          {count} / {MAX_TICKETS_PER_EVENT}
        </span>
      </div>
      <p className="mt-2 text-xs text-stone-500">
        Already booked: <span className="font-semibold tabular-nums">{bookedTicketCount}</span>
      </p>

      <SelectedTicketList lines={lines} />

      <div className="mt-4 flex items-baseline justify-between border-t border-stone-200 pt-4">
        <span className="text-sm text-stone-600">Total</span>
        <span className="text-xl font-semibold tabular-nums">{formatPrice(total)}</span>
      </div>

      {(count > 0 || busy) && (
        <HoldStatusBanner
          remainingMs={remainingMs}
          busy={busy}
          isActiveHold={Boolean(activeHold) && count > 0}
        />
      )}

      {activeHold && count > 0 && (
        <CheckoutForm
          amountCents={activeHold.amountCents}
          payerName={user?.name ?? ""}
          canCheckout={canCheckout}
          busy={busy}
          onSubmitCheckout={onSubmitCheckout}
        />
      )}

      {(count > 0 || activeHold !== undefined) && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void onClearSelection()}
          className="mt-2 w-full cursor-pointer rounded-xl px-4 py-2 text-sm text-stone-500 hover:bg-stone-100 hover:text-stone-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Release hold and clear selection
        </button>
      )}

      <BookingNotice checkoutResult={checkoutResult} notice={effectiveNotice} />

      <p className="mt-4 text-xs leading-relaxed text-stone-500">
        Up to {MAX_TICKETS_PER_EVENT} tickets per event. Ticket prices are set by the event
        organizer.
      </p>
    </aside>
  );
}
