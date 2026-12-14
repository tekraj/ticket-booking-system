export const BOOKING_STATUSES = ["HELD", "CONFIRMED", "EXPIRED", "RELEASED"] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const MAX_HOLD_EXTENSIONS = 2;
