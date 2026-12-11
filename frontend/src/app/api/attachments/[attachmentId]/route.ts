import { NextResponse, type NextRequest } from 'next/server';
import { callUpstream } from '@/lib/api/upstream';
import type { AttachmentUrl } from '@/lib/api/contracts';

interface Context {
  params: Promise<{ attachmentId: string }>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest, context: Context): Promise<NextResponse> {
  const { attachmentId } = await context.params;
  if (!UUID.test(attachmentId)) return new NextResponse(null, { status: 404 });
  const headers = new Headers(request.headers);
  const share = request.nextUrl.searchParams.get('share');
  if (share) headers.set('x-share-token', share);
  const upstream = await callUpstream({ method: 'GET', path: `/attachments/${attachmentId}/url`, incoming: headers });
  if (!upstream.ok) return new NextResponse(null, { status: upstream.status });
  const { url } = (await upstream.json()) as AttachmentUrl;
  const response = NextResponse.redirect(url, 302);
  response.headers.set('cache-control', 'private, max-age=60');
  return response;
}
