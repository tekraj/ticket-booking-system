import { z } from "zod";
import { CheckoutOutcome, MAX_TICKETS_PER_EVENT } from "../constants";

export const updateSeatHoldInputSchema = z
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
    if (input.seatIds.length + input.gaQuantity < 1) {
      context.addIssue({
        code: "custom",
        message: "Select at least one ticket or release the hold",
      });
    }
    if (input.seatIds.length + input.gaQuantity > MAX_TICKETS_PER_EVENT) {
      context.addIssue({
        code: "custom",
        message: `You can reserve at most ${MAX_TICKETS_PER_EVENT} tickets`,
      });
    }
  });

export type UpdateSeatHoldInput = z.infer<typeof updateSeatHoldInputSchema>;

export const reserveSeatsInputSchema = z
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

export type ReserveSeatsInput = z.infer<typeof reserveSeatsInputSchema>;

export const checkoutInputSchema = z.object({
  eventId: z.string().uuid(),
  holdId: z.string().uuid(),
  outcome: z.enum(CheckoutOutcome),
  idempotencyKey: z.string().uuid().optional(),
});

export type CheckoutInput = z.infer<typeof checkoutInputSchema>;

export const releaseHoldInputSchema = z.object({
  eventId: z.string().uuid(),
  holdId: z.string().uuid(),
});

export type ReleaseHoldInput = z.infer<typeof releaseHoldInputSchema>;
