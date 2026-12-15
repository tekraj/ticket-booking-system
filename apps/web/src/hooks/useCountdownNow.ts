import { useEffect, useState } from "react";

/**
 * Ticks once per second while `active` is true so hold countdowns and expired
 * seats update in the UI at the exact second of expiry.
 */
export function useCountdownNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);

  return now;
}
