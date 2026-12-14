import { NextResponse, type NextRequest } from 'next/server';
import { callUpstream } from '@/lib/api/upstream';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest): Promise<NextResponse> {
  const documentId = request.nextUrl.searchParams.get('documentId') ?? '';
  if (!UUID.test(documentId)) {
    return NextResponse.json({ statusCode: 400, code: 'VALIDATION_FAILED', message: 'documentId must be a UUID' }, { status: 400 });
  }
  return callUpstream({
    method: 'POST',
    path: '/auth/collab-ticket',
    body: new TextEncoder().encode(JSON.stringify({ documentId })).buffer as ArrayBuffer,
    contentType: 'application/json',
    incoming: request.headers,
  });
}
