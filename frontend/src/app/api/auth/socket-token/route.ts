import { NextResponse } from 'next/server';
import { readAccessToken } from '@/lib/auth/session';

export async function GET(): Promise<NextResponse> {
  const token = await readAccessToken();
  if (!token) {
    return NextResponse.json({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Not signed in' }, { status: 401 });
  }
  return NextResponse.json({ token }, { headers: { 'cache-control': 'no-store' } });
}
