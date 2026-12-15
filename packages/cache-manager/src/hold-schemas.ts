import { z } from "zod";
import { HoldStatus } from "@dhoomdhaam/types";

export const holdSchema = z
  .object({
    id: z.string().uuid(),
    eventId: z.string().uuid(),
    userId: z.string().uuid().optional(),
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
    status: z.enum(HoldStatus),
  })
  .superRefine((hold, context) => {
    if (hold.status === HoldStatus.Held && hold.ticketIds.length === 0) {
      context.addIssue({ code: "custom", message: "An active hold must contain tickets" });
    }
  });

export type Hold = z.infer<typeof holdSchema>;

export const holdExpiryEventSchema = z.object({
  eventId: z.string().uuid(),
  holdId: z.string().uuid(),
  expiresAtMs: z.number().int().positive(),
});

export type HoldExpiryEvent = z.infer<typeof holdExpiryEventSchema>;
