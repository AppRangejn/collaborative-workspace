export const ACCESS_COOKIE = 'cd_access';
export const REFRESH_COOKIE = 'cd_refresh';
export const CORRELATION_HEADER = 'x-correlation-id';
export const SHARE_TOKEN_HEADER = 'x-share-token';
export const REFRESH_BEFORE_EXPIRY_SECONDS = 60;

export interface SessionCookie {
  name: string;
  value: string;
  options: {
    httpOnly: true;
    secure: boolean;
    sameSite: 'lax';
    path: '/';
    expires: Date;
  };
}

export interface IssuedTokens {
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: string;
}

export function sessionCookies(tokens: IssuedTokens, secure: boolean, now = Date.now()): SessionCookie[] {
  const base = { httpOnly: true as const, secure, sameSite: 'lax' as const, path: '/' as const };
  return [
    {
      name: ACCESS_COOKIE,
      value: tokens.accessToken,
      options: { ...base, expires: new Date(now + tokens.accessTokenExpiresIn * 1000) },
    },
    {
      name: REFRESH_COOKIE,
      value: tokens.refreshToken,
      options: { ...base, expires: new Date(tokens.refreshTokenExpiresAt) },
    },
  ];
}
