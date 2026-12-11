import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { Input } from '@/components/ui/field';
import { EmptyState, SkeletonList } from '@/components/ui/states';
import { searchWorkspace } from '@/lib/data/loaders';

export const metadata: Metadata = { title: 'Search' };

interface Props {
  params: Promise<{ workspaceId: string }>;
  searchParams: Promise<{ q?: string | string[] }>;
}

async function Results({ params, searchParams }: Props) {
  const [{ workspaceId }, { q }] = await Promise.all([params, searchParams]);
  const query = typeof q === 'string' ? q.trim().slice(0, 200) : '';
  if (!query) return <EmptyState title="Search this workspace" description="Find pages by words in their title or content." />;
  const results = await searchWorkspace(workspaceId, query);
  if (results.length === 0) {
    return <EmptyState title="No matches" description={`Nothing matched “${query}”. Recently edited pages can take a few seconds to appear.`} />;
  }
  return (
    <ul className="flex flex-col gap-3">
      {results.map((result) => (
        <li key={result.id}>
          <Link href={`/w/${workspaceId}/d/${result.id}`} className="flex flex-col gap-1 rounded-lg border border-zinc-200 p-4 hover:border-zinc-400">
            <span className="font-medium">{result.title || 'Untitled'}</span>
            {result.snippet.length > 0 && (
              <span className="text-sm text-zinc-600">
                {result.snippet.map((segment, index) =>
                  segment.highlight ? (
                    <mark key={index} className="rounded bg-amber-100 px-0.5 text-zinc-900">
                      {segment.text}
                    </mark>
                  ) : (
                    <span key={index}>{segment.text}</span>
                  ),
                )}
              </span>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}

async function SearchBox({ params, searchParams }: Props) {
  const [{ workspaceId }, { q }] = await Promise.all([params, searchParams]);
  return (
    <search>
      <form action={`/w/${workspaceId}/search`}>
        <Input type="search" name="q" defaultValue={typeof q === 'string' ? q : ''} placeholder="Search pages" aria-label="Search pages" maxLength={200} />
      </form>
    </search>
  );
}

export default function SearchPage(props: Props) {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-10">
      <h1 className="text-2xl font-semibold">Search</h1>
      <Suspense fallback={<Input disabled aria-label="Search pages" />}>
        <SearchBox {...props} />
      </Suspense>
      <Suspense fallback={<SkeletonList rows={4} label="Searching" />}>
        <Results {...props} />
      </Suspense>
    </main>
  );
}
