type HoldStatusBannerProps = {
  remainingMs: number;
  busy: boolean;
  isActiveHold: boolean;
};

export function HoldStatusBanner({ remainingMs, busy, isActiveHold }: HoldStatusBannerProps) {
  const remainingMinutes = Math.floor(remainingMs / 60_000);
  const remainingSeconds = Math.floor((remainingMs % 60_000) / 1000);

  return (
    <p
      role="status"
      className={`mt-4 rounded-lg px-3 py-2 text-sm ${
        isActiveHold ? "bg-emerald-50 text-emerald-800" : "bg-sky-50 text-sky-800"
      }`}
    >
      {isActiveHold
        ? `Held for ${remainingMinutes}:${remainingSeconds.toString().padStart(2, "0")}`
        : busy
          ? "Updating your hold…"
          : "Reserving your selection…"}
    </p>
  );
}
