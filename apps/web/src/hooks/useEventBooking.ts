import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import {
  HoldUpdateStatus,
  MAX_TICKETS_PER_EVENT,
  PaymentStatus,
  checkoutInputSchema,
  releaseHoldInputSchema,
  reserveSeatsInputSchema,
  updateSeatHoldInputSchema,
  type CheckoutOutcome,
} from "@dhoomdhaam/types";
import { useCountdownNow } from "@web/hooks/useCountdownNow";
import { useSelectionStore } from "@web/stores/selection-store";
import { trpcClient, useTRPC } from "@web/trpc";
import type {
  CheckoutResult,
  HeldSeatInfo,
  ReservationResult,
  ReserveSeatsResult,
} from "@web/types/booking";
import type { SeatPlan } from "@web/types/events";

type UseEventBookingOptions = {
  eventId: string;
  plan: SeatPlan;
  bookedTicketCount: number;
  onPurchased: (ticketIds: string[]) => void;
  onSeatsHeldByOthers: (heldSeats: HeldSeatInfo[]) => void;
};

type PendingSeatConfirmation = {
  seatIds: string[];
  gaQuantity: number;
  heldSeats: HeldSeatInfo[];
  holdId?: string;
};

function extractErrorMessage(error: Error | string | object | null | undefined): string {
  if (error instanceof Error && error.message) return error.message;
  return "The request failed. Please try again.";
}

/**
 * Event-driven booking controller for an event page.
 * All server mutations (`reserveSeats`, `updateSeatHold`, `releaseHold`, `checkout`)
 * are invoked directly from `onClick` / `onSubmit` handlers—never from `useEffect`—with
 * in-flight button disabling (Layer 2) and idempotency keys (Layer 4).
 */
export function useEventBooking({
  eventId,
  plan,
  bookedTicketCount,
  onPurchased,
  onSeatsHeldByOthers,
}: UseEventBookingOptions) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const setEventHold = useSelectionStore((state) => state.setEventHold);
  const clearStoreEvent = useSelectionStore((state) => state.clear);

  // `undefined` = defer to server query on page load; `null` = explicitly cleared/completed.
  const [localHold, setLocalHold] = useState<ReservationResult | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [checkoutResult, setCheckoutResult] = useState<CheckoutResult>();
  const [pendingSeatConfirmation, setPendingSeatConfirmation] =
    useState<PendingSeatConfirmation | null>(null);

  const revisionRef = useRef(0);
  const reserveIdempotencyKeyRef = useRef<string | undefined>(undefined);
  const checkoutIdempotencyKeyRef = useRef<string | undefined>(undefined);

  const activeHoldQuery = useQuery(trpc.booking.activeHold.queryOptions({ eventId }));
  const rawHold =
    localHold === undefined ? (activeHoldQuery.data ?? undefined) : (localHold ?? undefined);

  const now = useCountdownNow(rawHold !== undefined);
  const isHoldExpired = rawHold !== undefined && rawHold.expiresAtMs <= now;
  const activeHold = rawHold && !isHoldExpired ? rawHold : undefined;

  const heldSeatIds =
    activeHold?.ticketIds.filter((ticketId) => plan.seatsById[ticketId] !== undefined) ?? [];
  const gaQuantity = activeHold ? Math.max(0, activeHold.ticketCount - heldSeatIds.length) : 0;
  const ownedTicketIds = activeHold?.ticketIds ?? [];
  const selectedCount = heldSeatIds.length + gaQuantity;
  const remainingQuota = Math.max(0, MAX_TICKETS_PER_EVENT - bookedTicketCount);

  function nextRevision(): number {
    revisionRef.current = Math.max(Date.now(), revisionRef.current + 1);
    return revisionRef.current;
  }

  function applyHoldState(reservation: ReservationResult | null): void {
    setLocalHold(reservation);
    queryClient.setQueryData(trpc.booking.activeHold.queryKey({ eventId }), reservation);
    if (!reservation) {
      clearStoreEvent(eventId);
      checkoutIdempotencyKeyRef.current = undefined;
      return;
    }
    const nextSeatIds = reservation.ticketIds.filter(
      (ticketId) => plan.seatsById[ticketId] !== undefined,
    );
    const nextGaQty = Math.max(0, reservation.ticketCount - nextSeatIds.length);
    setEventHold(
      eventId,
      { seatIds: nextSeatIds, gaQuantity: nextGaQty, holdId: reservation.holdId },
      reservation.ticketIds,
    );
  }

  async function commitSelectionChange(
    nextSeatIds: string[],
    nextGaQuantity: number,
  ): Promise<void> {
    if (busy || pendingSeatConfirmation) return;
    const nextCount = nextSeatIds.length + nextGaQuantity;
    if (nextCount > remainingQuota) {
      setNotice(
        `You can hold at most ${remainingQuota} more ticket${remainingQuota === 1 ? "" : "s"} for this event.`,
      );
      return;
    }

    setBusy(true);
    setNotice(undefined);
    setCheckoutResult(undefined);

    try {
      if (!activeHold) {
        if (nextCount === 0) return;
        const idempotencyKey = reserveIdempotencyKeyRef.current ?? crypto.randomUUID();
        reserveIdempotencyKeyRef.current = idempotencyKey;

        const input = await reserveSeatsInputSchema.parseAsync({
          eventId,
          seatIds: nextSeatIds,
          gaQuantity: nextGaQuantity,
          idempotencyKey,
        });
        const reserved = await trpcClient.booking.reserveSeats.mutate(input);
        if (reserved.status === "confirmation_required") {
          onSeatsHeldByOthers(reserved.heldSeats);
          setPendingSeatConfirmation({
            seatIds: nextSeatIds,
            gaQuantity: nextGaQuantity,
            heldSeats: reserved.heldSeats,
          });
          return;
        }
        reserveIdempotencyKeyRef.current = undefined;
        checkoutIdempotencyKeyRef.current = undefined;
        applyHoldState(reserved.reservation);
        return;
      }

      if (nextCount === 0) {
        const input = await releaseHoldInputSchema.parseAsync({
          eventId,
          holdId: activeHold.holdId,
        });
        await trpcClient.booking.releaseHold.mutate(input);
        applyHoldState(null);
        return;
      }

      const input = await updateSeatHoldInputSchema.parseAsync({
        eventId,
        seatIds: nextSeatIds,
        gaQuantity: nextGaQuantity,
        holdId: activeHold.holdId,
        revision: nextRevision(),
      });
      const updated = await trpcClient.booking.updateSeatHold.mutate(input);
      checkoutIdempotencyKeyRef.current = undefined;
      if (updated.heldSeats?.length) {
        onSeatsHeldByOthers(updated.heldSeats);
        const heldSeatIds = new Set(updated.heldSeats.map((seat) => seat.ticketId));
        const hasTicketsToContinue =
          nextGaQuantity > 0 || nextSeatIds.some((seatId) => !heldSeatIds.has(seatId));
        if (!hasTicketsToContinue) {
          applyHoldState(updated.reservation ?? activeHold);
          setNotice(
            nextSeatIds.length === 1 && nextGaQuantity === 0
              ? "That seat is already held by another fan."
              : "None of the selected seats are available.",
          );
          return;
        }
        setPendingSeatConfirmation({
          seatIds: nextSeatIds,
          gaQuantity: nextGaQuantity,
          heldSeats: updated.heldSeats,
          holdId: activeHold.holdId,
        });
        applyHoldState(updated.reservation ?? activeHold);
        return;
      }

      applyHoldState(updated.reservation);

      if (updated.status === HoldUpdateStatus.Conflict) {
        const suggestions = updated.suggestedSeats?.length
          ? ` Nearby available seats: ${updated.suggestedSeats.map((seat) => `${seat.row}${seat.number}`).join(", ")}.`
          : "";
        setNotice(
          `That selection was just taken. Your other held tickets are unchanged.${suggestions}`,
        );
      }
    } catch (error) {
      reserveIdempotencyKeyRef.current = undefined;
      setNotice(extractErrorMessage(error instanceof Error ? error : undefined));
    } finally {
      setBusy(false);
    }
  }

  async function handleContinueWithAvailableSeats(): Promise<void> {
    if (busy || !pendingSeatConfirmation) return;

    const unavailableSeatIds = new Set(
      pendingSeatConfirmation.heldSeats.map((seat) => seat.ticketId),
    );
    const seatIds = pendingSeatConfirmation.seatIds.filter((id) => !unavailableSeatIds.has(id));
    if (seatIds.length + pendingSeatConfirmation.gaQuantity === 0) return;

    setBusy(true);
    setNotice(undefined);
    try {
      if (pendingSeatConfirmation.holdId) {
        const input = await updateSeatHoldInputSchema.parseAsync({
          eventId,
          seatIds,
          gaQuantity: pendingSeatConfirmation.gaQuantity,
          holdId: pendingSeatConfirmation.holdId,
          revision: nextRevision(),
        });
        const updated = await trpcClient.booking.updateSeatHold.mutate(input);
        if (updated.heldSeats?.length) {
          onSeatsHeldByOthers(updated.heldSeats);
          const heldSeatIds = new Set(updated.heldSeats.map((seat) => seat.ticketId));
          const hasTicketsToContinue =
            pendingSeatConfirmation.gaQuantity > 0 ||
            seatIds.some((seatId) => !heldSeatIds.has(seatId));
          if (!hasTicketsToContinue) {
            setPendingSeatConfirmation(null);
            applyHoldState(updated.reservation ?? activeHold ?? null);
            setNotice("The remaining selection is no longer available.");
            return;
          }
          const allHeldSeats = new Map(
            [...pendingSeatConfirmation.heldSeats, ...updated.heldSeats].map((seat) => [
              seat.ticketId,
              seat,
            ]),
          );
          setPendingSeatConfirmation({
            seatIds,
            gaQuantity: pendingSeatConfirmation.gaQuantity,
            heldSeats: [...allHeldSeats.values()],
            holdId: pendingSeatConfirmation.holdId,
          });
          applyHoldState(updated.reservation ?? activeHold ?? null);
          return;
        }

        setPendingSeatConfirmation(null);
        applyHoldState(updated.reservation ?? activeHold ?? null);
        if (updated.status === HoldUpdateStatus.Conflict) {
          setNotice(
            "That selection is no longer available. Your other held tickets are unchanged.",
          );
        }
        return;
      }

      const idempotencyKey = reserveIdempotencyKeyRef.current ?? crypto.randomUUID();
      reserveIdempotencyKeyRef.current = idempotencyKey;
      const input = await reserveSeatsInputSchema.parseAsync({
        eventId,
        seatIds,
        gaQuantity: pendingSeatConfirmation.gaQuantity,
        idempotencyKey,
      });
      const result: ReserveSeatsResult = await trpcClient.booking.reserveSeats.mutate(input);
      if (result.status === "confirmation_required") {
        onSeatsHeldByOthers(result.heldSeats);
        const allHeldSeats = new Map(
          [...pendingSeatConfirmation.heldSeats, ...result.heldSeats].map((seat) => [
            seat.ticketId,
            seat,
          ]),
        );
        setPendingSeatConfirmation({
          seatIds,
          gaQuantity: pendingSeatConfirmation.gaQuantity,
          heldSeats: [...allHeldSeats.values()],
        });
        return;
      }

      reserveIdempotencyKeyRef.current = undefined;
      checkoutIdempotencyKeyRef.current = undefined;
      setPendingSeatConfirmation(null);
      applyHoldState(result.reservation);
    } catch (error) {
      setPendingSeatConfirmation(null);
      reserveIdempotencyKeyRef.current = undefined;
      setNotice(extractErrorMessage(error instanceof Error ? error : undefined));
    } finally {
      setBusy(false);
    }
  }

  function handleCancelSeatConfirmation(): void {
    setPendingSeatConfirmation(null);
    reserveIdempotencyKeyRef.current = undefined;
  }

  /** Direct `onClick` handler for seated map buttons. */
  async function handleToggleSeat(seatId: string): Promise<void> {
    const isSelected = heldSeatIds.includes(seatId);
    const nextSeatIds = isSelected
      ? heldSeatIds.filter((id) => id !== seatId)
      : [...heldSeatIds, seatId];
    await commitSelectionChange(nextSeatIds, gaQuantity);
  }

  /** Direct `onClick` handler for General Admission +/- stepper buttons. */
  async function handleChangeGaQuantity(nextQuantity: number): Promise<void> {
    const clamped = Math.min(
      Math.max(0, Math.floor(nextQuantity)),
      remainingQuota - heldSeatIds.length,
    );
    await commitSelectionChange(heldSeatIds, clamped);
  }

  /** Direct `onClick` handler for releasing the active hold and clearing selection. */
  async function handleClearSelection(): Promise<void> {
    if (busy) return;
    if (!activeHold) {
      applyHoldState(null);
      setNotice(undefined);
      return;
    }

    setBusy(true);
    setNotice(undefined);
    try {
      const input = await releaseHoldInputSchema.parseAsync({
        eventId,
        holdId: activeHold.holdId,
      });
      await trpcClient.booking.releaseHold.mutate(input);
      applyHoldState(null);
    } catch (error) {
      setNotice(extractErrorMessage(error instanceof Error ? error : undefined));
    } finally {
      setBusy(false);
    }
  }

  /** Direct `onSubmit` handler for completing checkout against the active hold. */
  async function handleCheckout(outcome: CheckoutOutcome): Promise<void> {
    if (busy || !activeHold || isHoldExpired) return;
    setBusy(true);
    setNotice(undefined);

    const idempotencyKey = checkoutIdempotencyKeyRef.current ?? crypto.randomUUID();
    checkoutIdempotencyKeyRef.current = idempotencyKey;

    try {
      const input = await checkoutInputSchema.parseAsync({
        eventId,
        holdId: activeHold.holdId,
        outcome,
        idempotencyKey,
      });
      const result = await trpcClient.booking.checkout.mutate(input);
      checkoutIdempotencyKeyRef.current = undefined;
      setCheckoutResult(result);

      if (result.status === PaymentStatus.Succeeded) {
        onPurchased(activeHold.ticketIds);
        applyHoldState(null);
      } else if (result.seatsReleased) {
        applyHoldState(null);
      }
    } catch (error) {
      setNotice(extractErrorMessage(error instanceof Error ? error : undefined));
    } finally {
      setBusy(false);
    }
  }

  return {
    activeHold,
    isHoldExpired,
    now,
    heldSeatIds,
    gaQuantity,
    ownedTicketIds,
    selectedCount,
    remainingQuota,
    busy,
    notice,
    checkoutResult,
    pendingSeatConfirmation,
    handleToggleSeat,
    handleChangeGaQuantity,
    handleClearSelection,
    handleCheckout,
    handleContinueWithAvailableSeats,
    handleCancelSeatConfirmation,
  };
}
