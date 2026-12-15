export enum ResourceReservationStatus {
  Conflict = "conflict",
  Reserved = "reserved",
  Existing = "existing",
  ActiveHoldExists = "active_hold_exists",
}

export enum ResourceSynchronizationStatus {
  Updated = "updated",
  Stale = "stale",
  Conflict = "conflict",
}
