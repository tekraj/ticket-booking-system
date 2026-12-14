export const USER_ROLES = ["FAN", "ADMIN"] as const;
export type UserRole = (typeof USER_ROLES)[number];
