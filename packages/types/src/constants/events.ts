export const EVENT_TIER_IDS = ["vip", "front", "ga"] as const;
export type TierId = (typeof EVENT_TIER_IDS)[number];
export type SeatedTierId = Exclude<TierId, "ga">;

export const EVENT_STATUSES = ["DRAFT", "PUBLISHED", "PAUSED", "CANCELLED", "ENDED"] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

export const PERFORMER_ROLES = ["HEADLINER", "SUPPORT"] as const;
export type PerformerRole = (typeof PERFORMER_ROLES)[number];

export const TICKET_STATUSES = ["AVAILABLE", "BLOCKED", "HELD", "SOLD"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const MAX_TICKETS_PER_EVENT = 8;
export const MAX_TICKETS_PER_FAN = MAX_TICKETS_PER_EVENT;
export const DEFAULT_HOLD_MINUTES = 10;
