export const BOOKING_STATUSES = ["HELD", "CONFIRMED", "EXPIRED", "RELEASED"] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const MAX_HOLD_EXTENSIONS = 2;
export const HOLD_RECORD_RETENTION_MS = 24 * 60 * 60 * 1000;
