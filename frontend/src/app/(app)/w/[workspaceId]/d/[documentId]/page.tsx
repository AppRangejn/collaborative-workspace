import { Suspense } from 'react';
import { DocumentPage } from '@/components/document/document-page';
import { DocumentSkeleton } from '@/components/document/document-skeleton';

interface Props {
  params: Promise<{ workspaceId: string; documentId: string }>;
}

async function Content({ params }: Props) {
  const { workspaceId, documentId } = await params;
  return <DocumentPage documentId={documentId} workspaceId={workspaceId} />;
}

export default function WorkspaceDocumentRoute({ params }: Props) {
  return (
    <Suspense fallback={<DocumentSkeleton />}>
      <Content params={params} />
    </Suspense>
  );
}
