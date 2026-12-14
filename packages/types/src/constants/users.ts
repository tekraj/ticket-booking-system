export const USER_ROLES = ["FAN", "ADMIN", "USER"] as const;
export type UserRole = (typeof USER_ROLES)[number];
