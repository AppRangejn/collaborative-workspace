import { NextResponse, type NextRequest } from 'next/server';
import { internalCallerHeaders } from '@/lib/api/internal';
import { serverConfig } from '@/lib/config';

interface Context {
  params: Promise<{ slug: string; attachmentId: string }>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export async function GET(_request: NextRequest, context: Context): Promise<NextResponse> {
  const { slug, attachmentId } = await context.params;
  if (!SLUG.test(slug) || !UUID.test(attachmentId)) return new NextResponse(null, { status: 404 });
  let upstream: Response;
  try {
    upstream = await fetch(`${serverConfig.apiUrl}/api/v1/public/pages/${slug}/attachments/${attachmentId}`, {
      headers: internalCallerHeaders(),
      redirect: 'manual',
      cache: 'no-store',
    });
  } catch {
    return new NextResponse(null, { status: 503 });
  }
  const location = upstream.headers.get('location');
  if (upstream.status >= 300 && upstream.status < 400 && location) {
    const response = NextResponse.redirect(location, 302);
    response.headers.set('cache-control', 'public, max-age=60');
    return response;
  }
  return new NextResponse(null, { status: upstream.status === 200 ? 502 : upstream.status });
}
