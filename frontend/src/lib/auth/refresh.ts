import type { IssuedTokens } from './cookies';
import { CORRELATION_HEADER } from './cookies';
import { isValidCorrelationId } from './correlation-id';

export async function refreshSession(
  apiUrl: string,
  refreshToken: string,
  forwarded: { correlationId?: string; userAgent?: string | null; forwardedFor?: string | null },
): Promise<IssuedTokens | null> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (isValidCorrelationId(forwarded.correlationId)) headers[CORRELATION_HEADER] = forwarded.correlationId;
  if (forwarded.userAgent) headers['user-agent'] = forwarded.userAgent;
  if (forwarded.forwardedFor) headers['x-forwarded-for'] = forwarded.forwardedFor;
  try {
    const response = await fetch(`${apiUrl}/api/v1/auth/refresh`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ refreshToken }),
      cache: 'no-store',
    });
    if (!response.ok) return null;
    return (await response.json()) as IssuedTokens;
  } catch {
    return null;
  }
}
