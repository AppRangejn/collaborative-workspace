import { CORRELATION_HEADER } from '../auth/cookies';

/*
 * Why the middleware checks public pages before rendering:
 * with `cacheComponents`, the first request for a slug that is not in the ISR cache yet is answered by streaming the
 * route's prerendered fallback shell right away. The status line (200) is already sent when the page calls
 * `notFound()`, so an unknown slug got "200 + noindex" until the not-found result was cached. Asking the API first
 * lets the middleware answer with a real 404 before any byte of the page is sent.
 *
 * Only positive answers are cached, briefly: a slug published a second ago must not stay 404, and an unpublished page
 * already reaches visitors with the same delay through the asynchronous ISR revalidation.
 */

const POSITIVE_TTL_MS = 5_000;
const MAX_CACHED = 1_000;
const TIMEOUT_MS = 1_500;
const known = new Map<string, number>();

function remember(slug: string, now: number): void {
  known.delete(slug);
  known.set(slug, now + POSITIVE_TTL_MS);
  // Map keeps insertion order, so the first key is the least recently confirmed slug.
  if (known.size > MAX_CACHED) known.delete(known.keys().next().value as string);
}

/** `true`/`false` when the API answered, `null` when it could not be asked (the page then renders as before). */
export async function publicPageExists(
  slug: string,
  options: { apiUrl: string; internalSecret: string; correlationId?: string; now?: number },
): Promise<boolean | null> {
  const now = options.now ?? Date.now();
  const until = known.get(slug);
  if (until !== undefined && until > now) return true;

  try {
    const response = await fetch(`${options.apiUrl.replace(/\/$/, '')}/api/v1/public/pages/${encodeURIComponent(slug)}`, {
      method: 'HEAD',
      headers: {
        'x-internal-secret': options.internalSecret,
        ...(options.correlationId && { [CORRELATION_HEADER]: options.correlationId }),
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 404) {
      known.delete(slug);
      return false;
    }
    if (!response.ok) return null;
    remember(slug, now);
    return true;
  } catch {
    return null;
  }
}

export function resetPublicPageExistsCache(): void {
  known.clear();
}
