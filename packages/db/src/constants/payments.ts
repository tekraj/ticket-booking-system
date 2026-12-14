export const PAYMENT_STATUSES = [
  "INITIATED",
  "PROCESSING",
  "SUCCEEDED",
  "FAILED",
  "REQUIRES_REFUND",
  "REFUNDED",
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const MAX_PAYMENT_ATTEMPTS = 3;

export const DEFAULT_CURRENCY = "USD";
