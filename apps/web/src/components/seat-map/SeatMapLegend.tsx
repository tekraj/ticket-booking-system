import { formatPrice } from "@web/lib/format";
import { TierId, TIERS } from "@web/lib/tiers";
import type { SeatPlan } from "@web/types/events";

type SeatMapLegendProps = {
  prices: SeatPlan["prices"];
};

export function SeatMapLegend({ prices }: SeatMapLegendProps) {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-stone-600">
      {Object.values(TierId).map((tier) => (
        <li key={tier} className="flex items-center gap-1.5">
          <span className={`h-3 w-3 rounded-sm ${TIERS[tier].swatch}`} />
          {TIERS[tier].label} · {formatPrice(prices[tier])}
        </li>
      ))}
      <li className="flex items-center gap-1.5">
        <span className="h-3 w-3 rounded-sm bg-orange-400" />
        Your ticket
      </li>
      <li className="flex items-center gap-1.5">
        <span className="h-3 w-3 rounded-sm border border-stone-300 bg-[repeating-linear-gradient(45deg,var(--color-stone-200)_0_2px,transparent_2px_4px)]" />
        Held by another fan
      </li>
      <li className="flex items-center gap-1.5">
        <span className="h-3 w-3 rounded-sm bg-stone-300" />
        Sold
      </li>
    </ul>
  );
}
