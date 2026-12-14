import 'server-only';
import { cacheLife, cacheTag } from 'next/cache';
import type { PublicPage } from '../api/contracts';
import { internalCallerHeaders } from '../api/internal';
import { serverConfig } from '../config';

export const PUBLIC_PAGE_SHELL_SLUG = 'shell';
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const publicPageTag = (slug: string): string => `public-page:${slug}`;

export async function getPublicPage(slug: string): Promise<PublicPage | null> {
  'use cache';
  cacheTag(publicPageTag(slug));
  cacheLife('hours');

  if (slug === PUBLIC_PAGE_SHELL_SLUG || !SLUG.test(slug)) return null;
  const response = await fetch(`${serverConfig.apiUrl}/api/v1/public/pages/${encodeURIComponent(slug)}`, {
    headers: internalCallerHeaders(),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Public page ${slug} failed with HTTP ${response.status}`);
  return (await response.json()) as PublicPage;
}
