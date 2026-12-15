import { NextResponse, type NextRequest } from 'next/server';
import {
  ACCESS_COOKIE,
  CORRELATION_HEADER,
  REFRESH_BEFORE_EXPIRY_SECONDS,
  REFRESH_COOKIE,
  sessionCookies,
} from './lib/auth/cookies';
import { resolveCorrelationId } from './lib/auth/correlation-id';
import { verifyAccessToken } from './lib/auth/jwt';
import { refreshSession } from './lib/auth/refresh';
import { isGuestOnlyPath, isPublicPath, isValidPublicPagePath, publicPageSlug, safeNextPath } from './lib/auth/routes';
import { publicPageExists } from './lib/content/public-page-exists';

function withCookieHeader(request: NextRequest, overrides: Record<string, string | null>): Headers {
  const headers = new Headers(request.headers);
  const jar = new Map(request.cookies.getAll().map((cookie) => [cookie.name, cookie.value]));
  for (const [name, value] of Object.entries(overrides)) {
    if (value === null) jar.delete(name);
    else jar.set(name, value);
  }
  headers.set('cookie', [...jar].map(([name, value]) => `${name}=${value}`).join('; '));
  return headers;
}

function continueWithCorrelation(request: NextRequest, correlationId: string): NextResponse {
  const headers = new Headers(request.headers);
  headers.set(CORRELATION_HEADER, correlationId);
  return NextResponse.next({ request: { headers } });
}

function notFound(request: NextRequest): NextResponse {
  return NextResponse.rewrite(new URL('/_not-found', request.url), { status: 404 });
}

function loginRedirect(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  if (pathname.startsWith('/api/')) {
    return NextResponse.json({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Session expired' }, { status: 401 });
  }
  const url = new URL('/login', request.url);
  url.searchParams.set('next', safeNextPath(`${pathname}${search}`));
  const response = NextResponse.redirect(url);
  response.cookies.delete(ACCESS_COOKIE);
  response.cookies.delete(REFRESH_COOKIE);
  return response;
}

export async function middleware(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  // Only a well-formed UUID from the client is kept; the header set here is what every server component,
  // route handler and API call downstream reads, so this is the single validation point on the frontend.
  const correlationId = resolveCorrelationId(request.headers.get(CORRELATION_HEADER));
  const publicKey = process.env.JWT_PUBLIC_KEY;
  if (!publicKey) throw new Error('JWT_PUBLIC_KEY is not configured for the edge middleware');
  const now = Math.floor(Date.now() / 1000);

  const accessToken = request.cookies.get(ACCESS_COOKIE)?.value;
  const refreshToken = request.cookies.get(REFRESH_COOKIE)?.value;
  const claims = await verifyAccessToken(accessToken, publicKey, now);
  const fresh = claims !== null && claims.exp - now > REFRESH_BEFORE_EXPIRY_SECONDS;

  if (isPublicPath(pathname)) {
    if (!isValidPublicPagePath(pathname)) return notFound(request);
    const slug = publicPageSlug(pathname);
    if (slug) {
      const exists = await publicPageExists(slug, {
        apiUrl: process.env.API_INTERNAL_URL ?? '',
        internalSecret: process.env.INTERNAL_API_SECRET ?? '',
        correlationId,
      });
      if (exists === false) return notFound(request);
    }
    return continueWithCorrelation(request, correlationId);
  }

  if (isGuestOnlyPath(pathname)) {
    if (claims) return NextResponse.redirect(new URL(safeNextPath(request.nextUrl.searchParams.get('next')), request.url));
    return continueWithCorrelation(request, correlationId);
  }

  if (fresh) return continueWithCorrelation(request, correlationId);

  if (!refreshToken) return claims ? continueWithCorrelation(request, correlationId) : loginRedirect(request);

  const tokens = await refreshSession(process.env.API_INTERNAL_URL ?? '', refreshToken, {
    correlationId,
    userAgent: request.headers.get('user-agent'),
    forwardedFor: request.headers.get('x-forwarded-for'),
  });
  if (!tokens) return claims ? continueWithCorrelation(request, correlationId) : loginRedirect(request);

  const headers = withCookieHeader(request, {
    [ACCESS_COOKIE]: tokens.accessToken,
    [REFRESH_COOKIE]: tokens.refreshToken,
  });
  headers.set(CORRELATION_HEADER, correlationId);
  const response = NextResponse.next({ request: { headers } });
  const secure = (process.env.FRONTEND_URL ?? '').startsWith('https://');
  for (const cookie of sessionCookies(tokens, secure)) {
    response.cookies.set(cookie.name, cookie.value, cookie.options);
  }
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml).*)'],
};
