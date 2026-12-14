export const THROTTLE = {
  DEFAULT: { ttl: 60_000, limit: 300 },
  REGISTER: { ttl: 60_000, limit: 10 },
  REFRESH: { ttl: 60_000, limit: 30 },
  SHARE_LINK_CREATE: { ttl: 60_000, limit: 10 },
  SHARE_BY_EMAIL: { ttl: 60_000, limit: 30 },
  SEARCH: { ttl: 60_000, limit: 60 },
  COLLAB_TICKET: { ttl: 60_000, limit: 120 },
  VERSION_WRITE: { ttl: 60_000, limit: 10 },
} as const;

export const LOGIN_LIMITS = {
  ACCOUNT_FAILURES: 5,
  ACCOUNT_WINDOW_MS: 15 * 60_000,
  ALERT_FAILURES: 300,
  ALERT_WINDOW_MS: 60_000,
} as const;
