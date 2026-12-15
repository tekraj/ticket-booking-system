export enum TierId {
  Vip = "vip",
  Front = "front",
  Ga = "ga",
}

export enum EventStatus {
  Draft = "DRAFT",
  Published = "PUBLISHED",
  Paused = "PAUSED",
  Cancelled = "CANCELLED",
  Ended = "ENDED",
}

export enum PerformerRole {
  Headliner = "HEADLINER",
  Support = "SUPPORT",
}

export enum TicketStatus {
  Available = "AVAILABLE",
  Blocked = "BLOCKED",
  Held = "HELD",
  Sold = "SOLD",
}

export enum SeatStatus {
  Available = "available",
  Held = "held",
  Sold = "sold",
  Blocked = "blocked",
}

export const MAX_TICKETS_PER_EVENT = 8;
export const MAX_TICKETS_PER_FAN = MAX_TICKETS_PER_EVENT;
export const DEFAULT_HOLD_MINUTES = 10;
export const EVENTS_PAGE_SIZE = 12;
