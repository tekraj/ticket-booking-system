import { z } from "zod";
import { MAX_TICKETS_PER_EVENT } from "./constants/events";

export const holdSchema = z
  .object({
    id: z.string().uuid(),
    eventId: z.string().uuid(),
    ticketIds: z.array(z.string().uuid()),
    items: z.array(
      z.object({
        ticketId: z.string().uuid(),
        tierId: z.string().uuid(),
        priceCents: z.number().int().nonnegative(),
      }),
    ),
    expiresAtMs: z.number().int().positive(),
    idempotencyKey: z.string().uuid(),
    revision: z.number().int().nonnegative().default(0),
    status: z.enum(["held", "sold", "available"]),
  })
  .superRefine((hold, context) => {
    if (hold.status === "held" && hold.ticketIds.length === 0) {
      context.addIssue({ code: "custom", message: "An active hold must contain tickets" });
    }
  });
export type Hold = z.infer<typeof holdSchema>;

  export const HOLD_EXPIRY_EVENT = "ticket.hold.expire";
  export const holdExpiryEventSchema = z.object({
    eventId: z.string().uuid(),
    holdId: z.string().uuid(),
    expiresAtMs: z.number().int().positive(),
  });
  export type HoldExpiryEvent = z.infer<typeof holdExpiryEventSchema>;

export const syncHoldInputSchema = z
  .object({
    eventId: z.string().uuid(),
    seatIds: z.array(z.string().uuid()).max(MAX_TICKETS_PER_EVENT),
    gaQuantity: z.number().int().min(0).max(MAX_TICKETS_PER_EVENT),
    holdId: z.string().uuid(),
    revision: z.number().int().positive(),
  })
  .superRefine((input, context) => {
    if (new Set(input.seatIds).size !== input.seatIds.length) {
      context.addIssue({ code: "custom", message: "Duplicate seat selection", path: ["seatIds"] });
    }
    if (input.seatIds.length + input.gaQuantity > MAX_TICKETS_PER_EVENT) {
      context.addIssue({
        code: "custom",
        message: `You can reserve at most ${MAX_TICKETS_PER_EVENT} tickets`,
      });
    }
  });
export type SyncHoldInput = z.infer<typeof syncHoldInputSchema>;

export const reserveInputSchema = z
  .object({
    eventId: z.string().uuid(),
    seatIds: z.array(z.string().uuid()).max(MAX_TICKETS_PER_EVENT),
    gaQuantity: z.number().int().min(0).max(MAX_TICKETS_PER_EVENT),
    idempotencyKey: z.string().uuid(),
  })
  .superRefine((input, context) => {
    if (new Set(input.seatIds).size !== input.seatIds.length) {
      context.addIssue({ code: "custom", message: "Duplicate seat selection", path: ["seatIds"] });
    }
    if (input.seatIds.length + input.gaQuantity < 1) {
      context.addIssue({ code: "custom", message: "Select at least one ticket" });
    }
    if (input.seatIds.length + input.gaQuantity > MAX_TICKETS_PER_EVENT) {
      context.addIssue({
        code: "custom",
        message: `You can reserve at most ${MAX_TICKETS_PER_EVENT} tickets`,
      });
    }
  });
export type ReserveInput = z.infer<typeof reserveInputSchema>;

export const checkoutInputSchema = z.object({
  eventId: z.string().uuid(),
  holdId: z.string().uuid(),
  buyerName: z.string().trim().min(1).max(160),
  buyerEmail: z.email().trim().max(254),
  outcome: z.enum(["approve", "decline"]),
});
export type CheckoutInput = z.infer<typeof checkoutInputSchema>;

export const releaseInputSchema = z.object({
  eventId: z.string().uuid(),
  holdId: z.string().uuid(),
});
export type ReleaseInput = z.infer<typeof releaseInputSchema>;

export type ReservationResult = {
  holdId: string;
  eventId: string;
  ticketIds: string[];
  ticketCount: number;
  amountCents: number;
  expiresAtMs: number;
};

export type SyncHoldResult = {
  status: "updated" | "conflict";
  reservation: ReservationResult | null;
};

export type CheckoutResult = {
  reference: string;
  status: "SUCCEEDED" | "FAILED";
  amountCents: number;
};

export const seatChangeSchema = z.object({
  eventId: z.string().uuid(),
  ticketIds: z.array(z.string().uuid()),
  status: z.enum(["held", "sold", "available"]),
  expiresAtMs: z.number().int().positive().optional(),
});
export type SeatChangeMessage = z.infer<typeof seatChangeSchema> & { offset?: number };
