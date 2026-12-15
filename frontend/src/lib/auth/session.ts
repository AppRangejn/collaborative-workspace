import 'server-only';
import { cookies, headers } from 'next/headers';
import { ACCESS_COOKIE, CORRELATION_HEADER, REFRESH_COOKIE, sessionCookies, type IssuedTokens } from './cookies';
import { serverConfig } from '../config';
import { isValidCorrelationId } from './correlation-id';

export async function readAccessToken(): Promise<string | undefined> {
  return (await cookies()).get(ACCESS_COOKIE)?.value;
}

export async function readRefreshToken(): Promise<string | undefined> {
  return (await cookies()).get(REFRESH_COOKIE)?.value;
}

export async function storeSession(tokens: IssuedTokens): Promise<void> {
  const store = await cookies();
  for (const cookie of sessionCookies(tokens, serverConfig.secureCookies)) {
    store.set(cookie.name, cookie.value, cookie.options);
  }
}

export async function clearSession(): Promise<void> {
  const store = await cookies();
  store.delete(ACCESS_COOKIE);
  store.delete(REFRESH_COOKIE);
}

export async function forwardedRequestHeaders(): Promise<Record<string, string>> {
  const incoming = await headers();
  const result: Record<string, string> = {};
  const correlationId = incoming.get(CORRELATION_HEADER);
  if (isValidCorrelationId(correlationId)) result[CORRELATION_HEADER] = correlationId;
  const forwardedFor = incoming.get('x-forwarded-for');
  if (forwardedFor) result['x-forwarded-for'] = forwardedFor;
  const userAgent = incoming.get('user-agent');
  if (userAgent) result['user-agent'] = userAgent;
  return result;
}
