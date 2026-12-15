import type { ShardDatabase } from "@dhoomdhaam/db";
import { HoldSyncStatus } from "@dhoomdhaam/types";
import type { PaymentStatus } from "@dhoomdhaam/types";

export type BookingTransaction = Parameters<Parameters<ShardDatabase["transaction"]>[0]>[0];
export type ReservationResult = {
  holdId: string;
  eventId: string;
  ticketIds: string[];
  ticketCount: number;
  amountCents: number;
  expiresAtMs: number;
};
export type SyncHoldResult = {
  status: HoldSyncStatus;
  reservation: ReservationResult | null;
};
export type CheckoutResult = {
  reference: string;
  status: PaymentStatus.Succeeded | PaymentStatus.Failed;
  amountCents: number;
};
export type ExistingCheckout = { eventId: string; userId: string; result: CheckoutResult };
