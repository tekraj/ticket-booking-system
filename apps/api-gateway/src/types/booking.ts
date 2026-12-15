import type { ShardDatabase } from "@dhoomdhaam/db";
import type { HoldUpdateStatus, PaymentStatus, TierId } from "@dhoomdhaam/types";

export type BookingTransaction = Parameters<Parameters<ShardDatabase["transaction"]>[0]>[0];

export type PricedTicketItem = {
  ticketId: string;
  tierId: string;
  priceCents: number;
};

export type PublishedBookingEvent = {
  id: string;
  cell: string;
  holdMinutes: number;
  maxTicketsPerFan: number;
};

export type FanTicketQuotaCheck = { allowed: true } | { allowed: false; message: string };

export type CreateTicketHoldResult =
  | { ok: true; reservation: ReservationResult }
  | { ok: false; reason: "ticket_quota_exceeded"; message: string }
  | { ok: false; reason: "ga_unavailable" }
  | { ok: false; reason: "seat_unavailable"; suggestedSeats: SuggestedSeat[] }
  | { ok: false; reason: "hold_in_use" }
  | { ok: false; reason: "reservation_closed" };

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

export type SuggestedSeat = {
  ticketId: string;
  tier: TierId;
  row: string;
  number: number;
};

export type UpdateHoldResult = {
  status: HoldUpdateStatus;
  reservation: ReservationResult | null;
  heldSeats?: HeldSeatInfo[];
  suggestedSeats?: SuggestedSeat[];
};

export type CheckoutResult = {
  reference: string;
  status: PaymentStatus.Succeeded | PaymentStatus.Failed;
  amountCents: number;
  attemptsRemaining: number;
  seatsReleased: boolean;
};

export type ExistingCheckout = { eventId: string; userId: string; result: CheckoutResult };
