export const THROTTLE = {
  DEFAULT: { ttl: 60_000, limit: 300 },
  LOGIN: { ttl: 60_000, limit: 5 },
  REGISTER: { ttl: 60_000, limit: 10 },
  SHARE_LINK_CREATE: { ttl: 60_000, limit: 10 },
} as const;
