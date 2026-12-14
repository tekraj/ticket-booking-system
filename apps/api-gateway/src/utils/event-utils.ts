import type { SeatStatus, TierId } from "@dhoomdhaam/types";

export function tierId(name: string): TierId {
  const normalized = name.toLowerCase();
  if (normalized.includes("vip")) return "vip";
  if (normalized.includes("front")) return "front";
  return "ga";
}

export function ticketStatus(
  status: string,
  redisValue: string | null,
): { status: SeatStatus; expiresAtMs?: number } {
  if (status === "SOLD" || redisValue === "SOLD") return { status: "sold" };
  if (status === "BLOCKED") return { status: "blocked" };
  if (status === "HELD") return { status: "held" };
  if (redisValue) return { status: "held" };
  return { status: "available" };
}
