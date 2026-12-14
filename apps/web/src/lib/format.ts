const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

/** Every price is shown in USD, whatever the fan's country. */
export function formatPrice(amount: number): string {
  return usd.format(amount);
}

/** Full date and time in the venue's own time zone, e.g. "Sat, Mar 6, 2027, 7:30 PM GMT+5:45". */
export function formatEventDateTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
    timeZoneName: "short",
  }).format(new Date(iso));
}

/** Month and day parts for the date badge on event cards, in the venue's time zone. */
export function eventDateParts(iso: string, timeZone: string): { month: string; day: string } {
  const parts = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone })
    .formatToParts(new Date(iso))
    .reduce<Record<string, string>>((acc, part) => ({ ...acc, [part.type]: part.value }), {});
  return { month: parts.month ?? "", day: parts.day ?? "" };
}
