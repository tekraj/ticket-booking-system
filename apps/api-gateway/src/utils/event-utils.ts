import { SeatStatus, TicketStatus, TierId } from "@dhoomdhaam/types";

export function tierId(name: string): TierId {
  const normalized = name.toLowerCase();
  if (normalized.includes("vip")) return TierId.Vip;
  if (normalized.includes("front")) return TierId.Front;
  return TierId.Ga;
}

export function ticketStatus(
  status: string,
  redisValue: string | null,
): { status: SeatStatus; expiresAtMs?: number } {
  if (status === TicketStatus.Sold || redisValue === TicketStatus.Sold) {
    return { status: SeatStatus.Sold };
  }
  if (status === TicketStatus.Blocked) return { status: SeatStatus.Blocked };
  if (status === TicketStatus.Held) return { status: SeatStatus.Held };
  if (redisValue) return { status: SeatStatus.Held };
  return { status: SeatStatus.Available };
}
