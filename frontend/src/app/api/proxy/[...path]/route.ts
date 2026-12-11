import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { callUpstream } from '@/lib/api/upstream';

interface Context {
  params: Promise<{ path: string[] }>;
}

const BLOCKED_PREFIXES = new Set(['auth', 'billing']);
const SEGMENT = /^[A-Za-z0-9._~-]+$/;

async function handle(request: NextRequest, context: Context): Promise<NextResponse> {
  const { path } = await context.params;
  const [first] = path;
  if (!first || BLOCKED_PREFIXES.has(first) || !path.every((segment) => SEGMENT.test(segment))) {
    return NextResponse.json({ statusCode: 404, code: 'NOT_FOUND', message: 'Not found' }, { status: 404 });
  }
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  return callUpstream({
    method: request.method,
    path: `/${path.join('/')}`,
    search: request.nextUrl.search,
    body: hasBody ? await request.arrayBuffer() : undefined,
    contentType: request.headers.get('content-type'),
    incoming: request.headers,
  });
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
