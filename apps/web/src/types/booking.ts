import type { HoldStatus, PaymentStatus } from "@dhoomdhaam/types";

export type ReservationResult = {
  holdId: string;
  eventId: string;
  ticketIds: string[];
  ticketCount: number;
  amountCents: number;
  expiresAtMs: number;
};

export type CheckoutResult = {
  reference: string;
  status: PaymentStatus.Succeeded | PaymentStatus.Failed;
  amountCents: number;
};

export type SeatChangeMessage = {
  eventId: string;
  ticketIds: string[];
  status: HoldStatus;
  expiresAtMs?: number;
  offset?: number;
};
