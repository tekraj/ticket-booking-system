import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  CheckoutOutcome,
  HoldSyncStatus,
  PaymentStatus,
  SeatStatus,
  checkoutInputSchema,
  syncHoldInputSchema,
} from "@dhoomdhaam/types";
import { formatPrice } from "@web/lib/format";
import { MAX_TICKETS_PER_EVENT, TierId, TIERS, type SeatedTierId } from "@web/lib/tiers";
import type { CheckoutResult, ReservationResult } from "@web/types/booking";
import type { Seat, SeatPlan } from "@web/types/events";
import {
  EMPTY_TICKET_IDS,
  ticketCount,
  useEventSelection,
  useSelectionStore,
} from "@web/stores/selection-store";
import { trpcClient } from "@web/trpc";
import { useWebUserAuth } from "@web/auth/user-auth";

type Line = {
  key: string;
  label: string;
  detail?: string;
  quantity: number;
  amount: number;
  unavailable: boolean;
};

export function SelectionSummary({
  eventId,
  plan,
  bookedTicketCount,
  onPurchased,
}: {
  eventId: string;
  plan: SeatPlan;
  bookedTicketCount: number;
  onPurchased: (ticketIds: string[]) => void;
}) {
  const { user } = useWebUserAuth();
  const selection = useEventSelection(eventId);
  const clear = useSelectionStore((state) => state.clear);
  const replace = useSelectionStore((state) => state.replace);
  const ownedTicketIds = useSelectionStore(
    (state) => state.ownedTicketIdsByEvent[eventId] ?? EMPTY_TICKET_IDS,
  );
  const setOwnedTicketIds = useSelectionStore((state) => state.setOwnedTicketIds);
  const [notice, setNotice] = useState<string>();
  const [hold, setHold] = useState<ReservationResult>();
  const [checkoutResult, setCheckoutResult] = useState<CheckoutResult>();
  const [outcome, setOutcome] = useState<CheckoutOutcome>(CheckoutOutcome.Approve);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const revision = useRef(0);
  const seatsById = useRef(plan.seatsById);
  seatsById.current = plan.seatsById;

  function nextRevision(): number {
    revision.current = Math.max(Date.now(), revision.current + 1);
    return revision.current;
  }

  const seats = selection.seatIds
    .map((id) => plan.seatsById[id])
    .filter((seat): seat is Seat => seat !== undefined)
    .sort((left, right) => left.row.localeCompare(right.row) || left.number - right.number);
  const lines: Line[] = ([TierId.Vip, TierId.Front] as SeatedTierId[]).flatMap((tier) => {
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
  });
  if (selection.gaQuantity > 0) {
    const ownGaCount = plan.ga.ticketIds.filter((ticketId) =>
      ownedTicketIds.includes(ticketId),
    ).length;
    lines.push({
      key: "ga",
      label: TIERS.ga.label,
      detail: "Standing",
      quantity: selection.gaQuantity,
      amount: selection.gaQuantity * plan.prices.ga,
      unavailable: selection.gaQuantity > plan.ga.remaining + ownGaCount,
    });
  }

  const count = ticketCount(selection);
  const total = lines.reduce((sum, line) => sum + line.amount, 0);
  const heldSeatIds =
    hold?.ticketIds.filter((ticketId) => plan.seatsById[ticketId] !== undefined) ?? [];
  const reservationMatches =
    hold !== undefined &&
    hold.holdId === selection.holdId &&
    heldSeatIds.length === selection.seatIds.length &&
    heldSeatIds.every((ticketId) => selection.seatIds.includes(ticketId)) &&
    hold.ticketCount - heldSeatIds.length === selection.gaQuantity;
  const canCheckout =
    count > 0 && reservationMatches && !lines.some((line) => line.unavailable) && !busy;
  const remainingMs = hold ? Math.max(0, hold.expiresAtMs - now) : 0;
  const remainingMinutes = Math.floor(remainingMs / 60_000);
  const remainingSeconds = Math.floor((remainingMs % 60_000) / 1000);

  useEffect(() => {
    if (!selection.holdId) {
      setHold(undefined);
      return;
    }

    const requestRevision = nextRevision();
    let active = true;
    setBusy(true);
    setNotice(undefined);
    void syncHoldInputSchema
      .parseAsync({
        eventId,
        seatIds: selection.seatIds,
        gaQuantity: selection.gaQuantity,
        holdId: selection.holdId,
        revision: requestRevision,
      })
      .then((input) => trpcClient.booking.sync.mutate(input))
      .then((result) => {
        if (!active || requestRevision !== revision.current) return;
        if (result.status === HoldSyncStatus.Conflict) {
          if (result.reservation) {
            const seatIds = result.reservation.ticketIds.filter(
              (ticketId) => seatsById.current[ticketId] !== undefined,
            );
            replace(eventId, {
              holdId: selection.holdId,
              seatIds,
              gaQuantity: result.reservation.ticketCount - seatIds.length,
            });
            setOwnedTicketIds(eventId, result.reservation.ticketIds);
            setHold(result.reservation);
          } else {
            clear(eventId);
            setHold(undefined);
          }
          setNotice("That selection was just taken. Your other held tickets are unchanged.");
          return;
        }
        setOwnedTicketIds(eventId, result.reservation?.ticketIds ?? []);
        setHold(result.reservation ?? undefined);
        setNow(Date.now());
        if (!result.reservation && count === 0) clear(eventId);
      })
      .catch((error: unknown) => {
        if (active && requestRevision === revision.current) {
          setNotice(
            error instanceof Error ? errorMessage(error) : "The request failed. Please try again.",
          );
        }
      })
      .finally(() => {
        if (active && requestRevision === revision.current) setBusy(false);
      });

    return () => {
      active = false;
    };
  }, [
    clear,
    count,
    eventId,
    replace,
    selection.gaQuantity,
    selection.holdId,
    selection.seatIds,
    setOwnedTicketIds,
  ]);

  useEffect(() => {
    if (!hold) return;
    const timer = setInterval(() => {
      const currentTime = Date.now();
      setNow(currentTime);
      if (currentTime < hold.expiresAtMs) return;
      setHold(undefined);
      setNotice("Your ticket hold expired. Select tickets again to continue.");
      const requestRevision = nextRevision();
      void syncHoldInputSchema
        .parseAsync({
          eventId,
          seatIds: [],
          gaQuantity: 0,
          holdId: hold.holdId,
          revision: requestRevision,
        })
        .then((input) => trpcClient.booking.sync.mutate(input))
        .then(() => clear(eventId))
        .catch((error) =>
          setNotice(
            error instanceof Error ? errorMessage(error) : "The request failed. Please try again.",
          ),
        );
    }, 1000);
    return () => clearInterval(timer);
  }, [clear, eventId, hold]);

  async function checkout(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!hold) return;
    setBusy(true);
    setNotice(undefined);
    try {
      const input = await checkoutInputSchema.parseAsync({
        eventId,
        holdId: hold.holdId,
        outcome,
      });
      const result = await trpcClient.booking.checkout.mutate(input);
      setCheckoutResult(result);
      if (result.status === PaymentStatus.Succeeded) onPurchased(hold.ticketIds);
      setHold(undefined);
      clear(eventId);
    } catch (error) {
      setNotice(
        error instanceof Error ? errorMessage(error) : "The request failed. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function clearSelection(): Promise<void> {
    if (selection.holdId) {
      const requestRevision = nextRevision();
      setBusy(true);
      try {
        const input = await syncHoldInputSchema.parseAsync({
          eventId,
          seatIds: [],
          gaQuantity: 0,
          holdId: selection.holdId,
          revision: requestRevision,
        });
        await trpcClient.booking.sync.mutate(input);
      } catch (error) {
        setNotice(
          error instanceof Error ? errorMessage(error) : "The request failed. Please try again.",
        );
        setBusy(false);
        return;
      }
      setHold(undefined);
    }
    clear(eventId);
    setBusy(false);
    setNotice(undefined);
  }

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
                {line.unavailable && (
                  <p className="text-xs text-rose-700">Some selected tickets are unavailable.</p>
                )}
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

      {count > 0 && (
        <p
          role="status"
          className={`mt-4 rounded-lg px-3 py-2 text-sm ${
            reservationMatches ? "bg-emerald-50 text-emerald-800" : "bg-sky-50 text-sky-800"
          }`}
        >
          {reservationMatches
            ? `Held for ${remainingMinutes}:${remainingSeconds.toString().padStart(2, "0")}`
            : busy
              ? "Reserving your selection…"
              : "Updating your hold…"}
        </p>
      )}

      {hold && count > 0 && (
        <form onSubmit={checkout} className="mt-4 space-y-3">
          <p className="text-sm text-stone-600">{formatPrice(hold.amountCents / 100)}</p>
          <p className="text-sm text-stone-600">Paying as {user?.name}</p>
          <label className="block text-sm font-medium">
            Test payment result
            <select
              value={outcome}
              onChange={(event) =>
                setOutcome(
                  event.target.value === CheckoutOutcome.Decline
                    ? CheckoutOutcome.Decline
                    : CheckoutOutcome.Approve,
                )
              }
              className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal"
            >
              <option value={CheckoutOutcome.Approve}>Approve payment</option>
              <option value={CheckoutOutcome.Decline}>Decline payment</option>
            </select>
          </label>
          <button
            type="submit"
            disabled={!canCheckout || remainingMs === 0}
            className="w-full cursor-pointer rounded-xl bg-rose-600 px-4 py-3 text-sm font-semibold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:bg-stone-200 disabled:text-stone-400"
          >
            {busy ? "Processing…" : "Complete checkout"}
          </button>
        </form>
      )}

      {(count > 0 || selection.holdId !== undefined) && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void clearSelection()}
          className="mt-2 w-full cursor-pointer rounded-xl px-4 py-2 text-sm text-stone-500 hover:bg-stone-100 hover:text-stone-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {hold || busy ? "Release hold and clear selection" : "Clear selection"}
        </button>
      )}

      {checkoutResult && (
        <p
          role="status"
          className={`mt-3 rounded-lg px-3 py-2 text-sm ${
            checkoutResult.status === PaymentStatus.Succeeded
              ? "bg-emerald-50 text-emerald-800"
              : "bg-rose-50 text-rose-800"
          }`}
        >
          {checkoutResult.status === PaymentStatus.Succeeded
            ? "Payment approved"
            : "Payment declined"}{" "}
          · Reference {checkoutResult.reference}
        </p>
      )}
      {notice && (
        <p role="alert" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          {notice}
        </p>
      )}
      <p className="mt-4 text-xs leading-relaxed text-stone-500">
        Up to {MAX_TICKETS_PER_EVENT} tickets per event. Ticket prices are set by the event
        organizer.
      </p>
    </aside>
  );
}

function errorMessage(error: Error): string {
  return error.message || "The request failed. Please try again.";
}
