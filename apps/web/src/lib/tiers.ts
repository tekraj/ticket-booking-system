import {
  EVENT_TIER_IDS,
  MAX_TICKETS_PER_EVENT,
  type SeatedTierId,
  type TierId,
} from "@dhoomdhaam/types";

export const TIER_IDS = EVENT_TIER_IDS;
export type { SeatedTierId, TierId };

/** A fan may hold at most this many tickets per event, across all tiers. */
export { MAX_TICKETS_PER_EVENT };

type Tier = {
  label: string;
  blurb: string;
  /** Solid colour for legends and chips. */
  swatch: string;
  /** Seat styles (seated tiers) or the GA area style. */
  available: string;
  selected: string;
};

// Full class names only: Tailwind finds classes by scanning the source.
export const TIERS: Record<TierId, Tier> = {
  vip: {
    label: "VIP",
    blurb: "Rows A–B, right at the stage",
    swatch: "bg-amber-400",
    available: "border-amber-400 bg-amber-50 text-amber-800 hover:bg-amber-200",
    selected: "border-amber-600 bg-amber-500 text-white shadow-sm",
  },
  front: {
    label: "Front Row",
    blurb: "Rows C–G, reserved seats",
    swatch: "bg-violet-500",
    available: "border-violet-400 bg-violet-50 text-violet-800 hover:bg-violet-200",
    selected: "border-violet-700 bg-violet-600 text-white shadow-sm",
  },
  ga: {
    label: "General Admission",
    blurb: "Standing floor, no assigned spot",
    swatch: "bg-sky-500",
    available: "border-sky-300 bg-sky-50 text-sky-900",
    selected: "border-sky-600 bg-sky-100 text-sky-900",
  },
};
