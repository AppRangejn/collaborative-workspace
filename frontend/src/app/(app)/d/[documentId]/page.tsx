import { Suspense } from 'react';
import { DocumentPage } from '@/components/document/document-page';
import { DocumentSkeleton } from '@/components/document/document-skeleton';

interface Props {
  params: Promise<{ documentId: string }>;
  searchParams: Promise<{ share?: string | string[] }>;
}

async function Content({ params, searchParams }: Props) {
  const [{ documentId }, { share }] = await Promise.all([params, searchParams]);
  return <DocumentPage documentId={documentId} shareToken={typeof share === 'string' ? share : undefined} />;
}

export default function SharedDocumentRoute(props: Props) {
  return (
    <Suspense fallback={<DocumentSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}
