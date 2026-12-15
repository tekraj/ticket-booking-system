import {
  CacheService,
  expiryKey,
  holdKey,
  holdRevisionKey,
  idempotencyKey,
  ticketHoldKey,
  type Hold,
} from "@dhoomdhaam/cache-manager";

export { expiryKey, holdKey, holdRevisionKey, idempotencyKey, ticketHoldKey };

export class HoldConflictError extends Error {
  constructor() {
    super("One or more selected tickets are already held");
    this.name = "HoldConflictError";
  }
}

export const holdCache = new CacheService<Hold>();
