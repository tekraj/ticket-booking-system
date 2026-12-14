export const SEAT_HISTORY_ACTIONS = [
  "HELD",
  "EXTENDED",
  "CONFIRMED",
  "EXPIRED",
  "RELEASED",
  "BLOCKED",
  "UNBLOCKED",
] as const;
export type SeatHistoryAction = (typeof SEAT_HISTORY_ACTIONS)[number];
