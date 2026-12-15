import { create } from "zustand";
import { persist } from "zustand/middleware";

/** The fan's active Redis-backed selection for a single event. */
export type EventSelection = {
  seatIds: string[];
  gaQuantity: number;
  holdId?: string;
};

type SelectionStore = {
  byEvent: Record<string, EventSelection>;
  ownedTicketIdsByEvent: Record<string, string[]>;
  ownerUserId: string | null;
  setEventHold: (eventId: string, selection: EventSelection, ownedTicketIds: string[]) => void;
  setOwnerUserId: (userId: string) => void;
  clearAll: () => void;
  clear: (eventId: string) => void;
};

export const EMPTY_SELECTION: EventSelection = { seatIds: [], gaQuantity: 0 };
export const EMPTY_TICKET_IDS: string[] = [];

export function ticketCount(selection: EventSelection): number {
  return selection.seatIds.length + selection.gaQuantity;
}

/**
 * Persists the fan's active hold metadata in localStorage across reloads.
 * Mutations to Redis are triggered directly by user `onClick` / `onSubmit` handlers,
 * never via reactive `useEffect` watchers.
 */
export const useSelectionStore = create<SelectionStore>()(
  persist(
    (set) => ({
      byEvent: {},
      ownedTicketIdsByEvent: {},
      ownerUserId: null,

      setEventHold: (eventId, selection, ownedTicketIds) =>
        set((state) => ({
          byEvent: { ...state.byEvent, [eventId]: selection },
          ownedTicketIdsByEvent: { ...state.ownedTicketIdsByEvent, [eventId]: ownedTicketIds },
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

export function useEventSelection(eventId: string): EventSelection {
  return useSelectionStore((state) => state.byEvent[eventId] ?? EMPTY_SELECTION);
}

export function useOwnedTicketIds(eventId: string): string[] {
  return useSelectionStore((state) => state.ownedTicketIdsByEvent[eventId] ?? EMPTY_TICKET_IDS);
}
