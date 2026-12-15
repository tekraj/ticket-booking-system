import { create } from "zustand";
import { persist } from "zustand/middleware";
import { MAX_TICKETS_PER_EVENT } from "@web/lib/tiers";

/** The fan's selected tickets and the id of their Redis-backed event hold. */
export type EventSelection = {
  /** Seats in the seated tiers (VIP, Front Row). */
  seatIds: string[];
  /** General Admission is counted, not seated. */
  gaQuantity: number;
  /** Stable identifier for this event's Redis-backed cart hold. */
  holdId?: string;
};

type SelectionStore = {
  byEvent: Record<string, EventSelection>;
  ownedTicketIdsByEvent: Record<string, string[]>;
  ownerUserId: string | null;
  toggleSeat: (eventId: string, seatId: string) => void;
  setGaQuantity: (eventId: string, quantity: number) => void;
  replace: (eventId: string, selection: EventSelection) => void;
  setOwnedTicketIds: (eventId: string, ticketIds: string[]) => void;
  setOwnerUserId: (userId: string) => void;
  clearAll: () => void;
  clear: (eventId: string) => void;
};

export const EMPTY_SELECTION: EventSelection = { seatIds: [], gaQuantity: 0 };
export const EMPTY_TICKET_IDS: string[] = [];

export function ticketCount(selection: EventSelection): number {
  return selection.seatIds.length + selection.gaQuantity;
}

/** Selection is mirrored to Redis by the api-gateway as soon as it changes. */
export const useSelectionStore = create<SelectionStore>()(
  persist(
    (set) => ({
      byEvent: {},
      ownedTicketIdsByEvent: {},
      ownerUserId: null,

      toggleSeat: (eventId, seatId) =>
        set((state) => {
          const current = state.byEvent[eventId] ?? EMPTY_SELECTION;
          const isSelected = current.seatIds.includes(seatId);
          if (!isSelected && ticketCount(current) >= MAX_TICKETS_PER_EVENT) return state;
          const seatIds = isSelected
            ? current.seatIds.filter((id) => id !== seatId)
            : [...current.seatIds, seatId];
          return {
            byEvent: {
              ...state.byEvent,
              [eventId]: {
                ...current,
                seatIds,
                ...(!isSelected && current.holdId === undefined
                  ? { holdId: crypto.randomUUID() }
                  : {}),
              },
            },
          };
        }),

      setGaQuantity: (eventId, quantity) =>
        set((state) => {
          const current = state.byEvent[eventId] ?? EMPTY_SELECTION;
          const max = MAX_TICKETS_PER_EVENT - current.seatIds.length;
          const gaQuantity = Math.min(Math.max(0, Math.floor(quantity)), max);
          return {
            byEvent: {
              ...state.byEvent,
              [eventId]: {
                ...current,
                gaQuantity,
                ...(gaQuantity > current.gaQuantity && current.holdId === undefined
                  ? { holdId: crypto.randomUUID() }
                  : {}),
              },
            },
          };
        }),

      replace: (eventId, selection) =>
        set((state) => ({
          byEvent: { ...state.byEvent, [eventId]: selection },
        })),

      setOwnedTicketIds: (eventId, ticketIds) =>
        set((state) => ({
          ownedTicketIdsByEvent: { ...state.ownedTicketIdsByEvent, [eventId]: ticketIds },
        })),

      setOwnerUserId: (userId) => set({ ownerUserId: userId }),

      clearAll: () => set({ byEvent: {}, ownedTicketIdsByEvent: {}, ownerUserId: null }),

      clear: (eventId) =>
        set((state) => {
          const { [eventId]: _removed, ...rest } = state.byEvent;
          const { [eventId]: _removedOwned, ...ownedTicketIdsByEvent } =
            state.ownedTicketIdsByEvent;
          return { byEvent: rest, ownedTicketIdsByEvent };
        }),
    }),
    {
      name: "dhoomdhaam-ticket-selection",
      partialize: (state) => ({
        byEvent: state.byEvent,
        ownedTicketIdsByEvent: state.ownedTicketIdsByEvent,
        ownerUserId: state.ownerUserId,
      }),
    },
  ),
);

/** The selection for one event; a stable empty object when nothing is picked. */
export function useEventSelection(eventId: string): EventSelection {
  return useSelectionStore((state) => state.byEvent[eventId] ?? EMPTY_SELECTION);
}

export function useOwnedTicketIds(eventId: string): string[] {
  return useSelectionStore((state) => state.ownedTicketIdsByEvent[eventId] ?? EMPTY_TICKET_IDS);
}
