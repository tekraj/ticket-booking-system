export enum PaymentStatus {
  Initiated = "INITIATED",
  Processing = "PROCESSING",
  Succeeded = "SUCCEEDED",
  Failed = "FAILED",
  RequiresRefund = "REQUIRES_REFUND",
  Refunded = "REFUNDED",
}

export enum CheckoutOutcome {
  Approve = "approve",
  Decline = "decline",
}

export const MAX_PAYMENT_ATTEMPTS = 3;
export const DEFAULT_CURRENCY = "USD";
