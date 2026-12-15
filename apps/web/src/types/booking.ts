import type { HoldStatus, PaymentStatus } from "@dhoomdhaam/types";

export type ReservationResult = {
  holdId: string;
  eventId: string;
  ticketIds: string[];
  ticketCount: number;
  amountCents: number;
  expiresAtMs: number;
};

export type HeldSeatInfo = {
  ticketId: string;
  expiresAtMs: number;
};

export type ReserveSeatsResult =
  | { status: "reserved"; reservation: ReservationResult }
  | { status: "confirmation_required"; heldSeats: HeldSeatInfo[] };

export type CheckoutResult = {
  reference: string;
  status: PaymentStatus.Succeeded | PaymentStatus.Failed;
  amountCents: number;
  attemptsRemaining: number;
  seatsReleased: boolean;
};

export type SeatChangeMessage = {
  eventId: string;
  ticketIds: string[];
  status: HoldStatus;
  expiresAtMs?: number;
  offset?: number;
};
