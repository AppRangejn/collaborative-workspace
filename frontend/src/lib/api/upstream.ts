import 'server-only';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { serverConfig } from '../config';
import { ACCESS_COOKIE, CORRELATION_HEADER, REFRESH_COOKIE, SHARE_TOKEN_HEADER, sessionCookies } from '../auth/cookies';
import { isValidCorrelationId } from '../auth/correlation-id';
import { refreshSession } from '../auth/refresh';

const correlationIdOf = (headers: Headers): string | undefined => {
  const value = headers.get(CORRELATION_HEADER);
  return isValidCorrelationId(value) ? value : undefined;
};

const FORWARDED_RESPONSE_HEADERS = ['content-type', 'location', CORRELATION_HEADER];

export interface UpstreamRequest {
  method: string;
  path: string;
  search?: string;
  body?: ArrayBuffer;
  contentType?: string | null;
  incoming: Headers;
  redirect?: RequestRedirect;
}

function upstreamHeaders(input: UpstreamRequest, accessToken: string | undefined): Headers {
  const headers = new Headers();
  if (accessToken) headers.set('authorization', `Bearer ${accessToken}`);
  if (input.contentType) headers.set('content-type', input.contentType);
  // x-forwarded-for was already reduced to the verified client address by server/client-ip.cjs.
  for (const name of [SHARE_TOKEN_HEADER, 'user-agent', 'x-forwarded-for']) {
    const value = input.incoming.get(name);
    if (value) headers.set(name, value);
  }
  const correlationId = input.incoming.get(CORRELATION_HEADER);
  if (isValidCorrelationId(correlationId)) headers.set(CORRELATION_HEADER, correlationId);
  return headers;
}

export async function callUpstream(input: UpstreamRequest): Promise<NextResponse> {
  const store = await cookies();
  let accessToken = store.get(ACCESS_COOKIE)?.value;
  const refreshToken = store.get(REFRESH_COOKIE)?.value;
  const url = `${serverConfig.apiUrl}/api/v1${input.path}${input.search ?? ''}`;

  const send = (token: string | undefined) =>
    fetch(url, {
      method: input.method,
      headers: upstreamHeaders(input, token),
      body: input.body && input.body.byteLength > 0 ? input.body : undefined,
      redirect: input.redirect ?? 'follow',
      cache: 'no-store',
    });

  let upstream: Response;
  try {
    upstream = await send(accessToken);
  } catch {
    return NextResponse.json(
      { statusCode: 503, code: 'SERVICE_UNAVAILABLE', message: 'Backend is unreachable' },
      { status: 503 },
    );
  }

  let renewed: Awaited<ReturnType<typeof refreshSession>> = null;
  if (upstream.status === 401 && refreshToken) {
    renewed = await refreshSession(serverConfig.apiUrl, refreshToken, {
      correlationId: correlationIdOf(input.incoming),
      userAgent: input.incoming.get('user-agent'),
      forwardedFor: input.incoming.get('x-forwarded-for'),
    });
    if (renewed) {
      accessToken = renewed.accessToken;
      upstream = await send(accessToken);
    }
  }

  const headers = new Headers();
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  headers.set('cache-control', 'no-store');
  const body = upstream.status === 204 || upstream.status === 304 ? null : await upstream.arrayBuffer();
  const response = new NextResponse(body, { status: upstream.status, headers });
  if (renewed) {
    for (const cookie of sessionCookies(renewed, serverConfig.secureCookies)) {
      response.cookies.set(cookie.name, cookie.value, cookie.options);
    }
  }
  return response;
}
