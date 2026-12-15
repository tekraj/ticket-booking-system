import {
  CacheService,
  bookingRateLimitKey,
  expiryKey,
  fanActionLockKey,
  fanActiveHoldKey,
  holdKey,
  holdRevisionKey,
  idempotencyKey,
  ticketHoldKey,
  type Hold,
} from "@dhoomdhaam/cache-manager";

export {
  bookingRateLimitKey,
  expiryKey,
  fanActionLockKey,
  fanActiveHoldKey,
  holdKey,
  holdRevisionKey,
  idempotencyKey,
  ticketHoldKey,
};

export class HoldConflictError extends Error {
  constructor(message = "One or more selected tickets are already held") {
    super(message);
    this.name = "HoldConflictError";
  }
}

export class ActiveHoldExistsError extends Error {
  constructor(
    public readonly existingHoldId: string,
    message = "You already have an active hold for this event. Update or release it before starting another.",
  ) {
    super(message);
    this.name = "ActiveHoldExistsError";
  }
}

export const holdCache = new CacheService<Hold>();
