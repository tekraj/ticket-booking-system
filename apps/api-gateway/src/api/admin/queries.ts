import { createHmac, timingSafeEqual } from "node:crypto";
import { desc, isNull } from "drizzle-orm";
import { db, events } from "@dhoomdhaam/db";
import { TicketStatus } from "@dhoomdhaam/types";
import { env } from "@api-gateway/env.js";
import type { AdminUser } from "@api-gateway/types/admin";

export function constantTimeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

export function createAdminSignature(payload: string): string {
  return createHmac("sha256", env.ADMIN_PASSWORD).update(payload).digest("base64url");
}

/** Verifies the admin bearer token using constant-time HMAC signature validation. */
export function getAdminUser(authorization: string | undefined): AdminUser | null {
  if (!authorization?.startsWith("Bearer ")) return null;
  const token = authorization.slice("Bearer ".length);
  const [expiresAtText, signature, extra] = token.split(".");
  if (!expiresAtText || !signature || extra !== undefined) return null;

  const expiresAt = Number(expiresAtText);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Math.floor(Date.now() / 1000)) return null;

  const payload = `${env.ADMIN_USERNAME}:${expiresAt}`;
  if (!constantTimeEqual(signature, createAdminSignature(payload))) return null;
  return { username: env.ADMIN_USERNAME };
}

/**
 * ============================================================================
 * NEW EVENT / ADMIN CATALOG FLOW
 * ============================================================================
 * Lists catalog events and sold ticket counts for the admin panel. Reads from
 * the Read DB (`db`) while event creation writes to the Catalog DB and
 * generates tickets inside the event's assigned regional write shard (`us`/`eu`/`ap`).
 */
export async function listAdminEvents() {
  const records = await db.query.events.findMany({
    where: isNull(events.deletedAt),
    orderBy: [desc(events.createdAt)],
    with: {
      venue: { with: { city: true } },
      tiers: true,
      tickets: true,
    },
  });
  return records.map((event) => {
    const tiers = event.tiers.filter((tier) => tier.deletedAt === null);
    return {
      id: event.id,
      title: event.title,
      slug: event.slug,
      status: event.status,
      startsAt: event.startsAt.toISOString(),
      venue: event.venue.name,
      city: event.venue.city.name,
      capacity: tiers.reduce((total, tier) => total + (tier.capacity ?? 0), 0),
      sold: event.tickets.filter(
        (ticket) => ticket.status === TicketStatus.Sold && ticket.deletedAt === null,
      ).length,
      tiers: tiers.map((tier) => ({
        name: tier.name,
        priceCents: tier.priceCents,
        capacity: tier.capacity,
      })),
    };
  });
}
