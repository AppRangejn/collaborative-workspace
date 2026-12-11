import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { BlockRenderer } from '@/components/content/block-renderer';
import { formatDateTime } from '@/components/ui/format';
import { getPublicPage, PUBLIC_PAGE_SHELL_SLUG } from '@/lib/content/public-pages';

interface Props {
  params: Promise<{ slug: string }>;
}

export function generateStaticParams(): Array<{ slug: string }> {
  return [{ slug: PUBLIC_PAGE_SHELL_SLUG }];
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const page = await getPublicPage(slug);
  if (!page) notFound();
  return {
    title: page.title,
    description: page.description,
    alternates: { canonical: `/p/${page.slug}` },
    openGraph: {
      type: 'article',
      title: page.title,
      description: page.description,
      publishedTime: page.publishedAt,
      modifiedTime: page.updatedAt,
      url: `/p/${page.slug}`,
    },
    twitter: { card: 'summary', title: page.title, description: page.description },
  };
}

export default async function PublicPageRoute({ params }: Props) {
  const { slug } = await params;
  const page = await getPublicPage(slug);
  if (!page) notFound();

  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <article>
        <header className="mb-8 border-b border-zinc-200 pb-6">
          <h1 className="text-4xl font-bold tracking-tight">{page.title}</h1>
          <p className="mt-3 text-sm text-zinc-500">
            Updated <time dateTime={page.updatedAt}>{formatDateTime(page.updatedAt)}</time>
          </p>
        </header>
        <BlockRenderer
          blocks={page.blocks}
          imageSrc={(attachmentId) => `/api/public/pages/${page.slug}/attachments/${attachmentId}`}
        />
      </article>
      <footer className="mt-16 border-t border-zinc-200 pt-6 text-xs text-zinc-400">Published with Collab Docs</footer>
    </main>
  );
}
