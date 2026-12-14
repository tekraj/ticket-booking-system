export const SEAT_MAP_STATUSES = ["DRAFT", "PUBLISHED", "ARCHIVED"] as const;
export type SeatMapStatus = (typeof SEAT_MAP_STATUSES)[number];

export const SEAT_MAP_SECTION_KINDS = ["SEATED", "STANDING", "FEATURE"] as const;
export type SeatMapSectionKind = (typeof SEAT_MAP_SECTION_KINDS)[number];

export type Point = { x: number; y: number };
