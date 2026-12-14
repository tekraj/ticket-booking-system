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
