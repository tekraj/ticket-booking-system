function eventKey(eventId: string): string {
  return `event:{${eventId}}`;
}

export function holdKey(eventId: string, holdId: string): string {
  return `${eventKey(eventId)}:hold:${holdId}`;
}

export function idempotencyKey(eventId: string, id: string): string {
  return `${eventKey(eventId)}:idempotency:${id}`;
}

export function holdRevisionKey(eventId: string, holdId: string): string {
  return `${eventKey(eventId)}:hold-revision:${holdId}`;
}

export function expiryKey(eventId: string): string {
  return `${eventKey(eventId)}:holds:expiry`;
}

export function ticketHoldKey(eventId: string, ticketId: string): string {
  return `${eventKey(eventId)}:ticket:${ticketId}`;
}

/** Tracks the single active hold a fan may own for an event (Layer 6 double-booking guard). */
export function fanActiveHoldKey(eventId: string, userId: string): string {
  return `${eventKey(eventId)}:fan-hold:${userId}`;
}

/** Short-lived lock enforcing one in-flight booking action per fan per event (Layer 5). */
export function fanActionLockKey(eventId: string, userId: string): string {
  return `${eventKey(eventId)}:fan-lock:${userId}`;
}

/** Per-fan, per-event sliding/fixed window rate-limit counter (Layer 3). */
export function bookingRateLimitKey(eventId: string, userId: string): string {
  return `${eventKey(eventId)}:rate-limit:${userId}`;
}
