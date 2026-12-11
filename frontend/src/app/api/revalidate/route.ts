import { revalidateTag } from 'next/cache';
import { NextResponse, type NextRequest } from 'next/server';
import { publicPageTag } from '@/lib/content/public-pages';
import { timingSafeEqualStrings } from '@/lib/content/timing-safe';

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export async function POST(request: NextRequest): Promise<NextResponse> {
  const secret = process.env.FRONTEND_REVALIDATE_SECRET ?? '';
  const provided = request.headers.get('x-revalidate-secret') ?? '';
  if (!secret || !timingSafeEqualStrings(provided, secret)) {
    return NextResponse.json({ revalidated: false, message: 'Invalid secret' }, { status: 401 });
  }

  let slug: unknown;
  try {
    slug = ((await request.json()) as { slug?: unknown }).slug;
  } catch {
    slug = undefined;
  }
  if (typeof slug !== 'string' || slug.length > 120 || !SLUG.test(slug)) {
    return NextResponse.json({ revalidated: false, message: 'Invalid slug' }, { status: 400 });
  }

  revalidateTag(publicPageTag(slug), { expire: 0 });
  return NextResponse.json({ revalidated: true, slug, now: Date.now() });
}
