export enum BookingStatus {
  Held = "HELD",
  Confirmed = "CONFIRMED",
  Expired = "EXPIRED",
  Released = "RELEASED",
}

export enum HoldStatus {
  Held = "held",
  Sold = "sold",
  Available = "available",
}

export enum HoldUpdateStatus {
  Updated = "updated",
  Conflict = "conflict",
}

export const HOLD_EXPIRY_EVENT = "ticket.hold.expire";
export const MAX_HOLD_EXTENSIONS = 2;
export const HOLD_RECORD_RETENTION_MS = 24 * 60 * 60 * 1000;
