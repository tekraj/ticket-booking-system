import { create } from "zustand";
import { MAX_TICKETS_PER_EVENT } from "../lib/tiers";

/** What the fan has picked for one event, before reserving. */
export type EventSelection = {
  /** Seats in the seated tiers (VIP, Front Row). */
  seatIds: string[];
  /** General Admission is counted, not seated. */
  gaQuantity: number;
};

type SelectionStore = {
  byEvent: Record<string, EventSelection>;
  toggleSeat: (eventId: string, seatId: string) => void;
  setGaQuantity: (eventId: string, quantity: number) => void;
  clear: (eventId: string) => void;
};

export const EMPTY_SELECTION: EventSelection = { seatIds: [], gaQuantity: 0 };

export function ticketCount(selection: EventSelection): number {
  return selection.seatIds.length + selection.gaQuantity;
}

/**
 * Client-side selection only. The server stays the authority on availability: reserving
 * (later) asks the api-gateway to hold these exact tickets, and it can still refuse.
 */
export const useSelectionStore = create<SelectionStore>()((set) => ({
  byEvent: {},

  toggleSeat: (eventId, seatId) =>
    set((state) => {
      const current = state.byEvent[eventId] ?? EMPTY_SELECTION;
      const isSelected = current.seatIds.includes(seatId);
      if (!isSelected && ticketCount(current) >= MAX_TICKETS_PER_EVENT) return state;
      const seatIds = isSelected
        ? current.seatIds.filter((id) => id !== seatId)
        : [...current.seatIds, seatId];
      return { byEvent: { ...state.byEvent, [eventId]: { ...current, seatIds } } };
    }),

  setGaQuantity: (eventId, quantity) =>
    set((state) => {
      const current = state.byEvent[eventId] ?? EMPTY_SELECTION;
      const max = MAX_TICKETS_PER_EVENT - current.seatIds.length;
      const gaQuantity = Math.min(Math.max(0, Math.floor(quantity)), max);
      return { byEvent: { ...state.byEvent, [eventId]: { ...current, gaQuantity } } };
    }),

  clear: (eventId) =>
    set((state) => {
      const { [eventId]: _removed, ...rest } = state.byEvent;
      return { byEvent: rest };
    }),
}));

/** The selection for one event; a stable empty object when nothing is picked. */
export function useEventSelection(eventId: string): EventSelection {
  return useSelectionStore((state) => state.byEvent[eventId] ?? EMPTY_SELECTION);
}
