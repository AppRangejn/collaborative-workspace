export const THROTTLE = {
  DEFAULT: { name: 'default', ttl: 60_000, limit: 120 },
  LOGIN: { name: 'login', ttl: 60_000, limit: 5 },
  PUBLIC_LINK_CREATE: { name: 'public-link-create', ttl: 60_000, limit: 10 },
} as const;
