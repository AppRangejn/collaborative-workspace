import { notFound } from 'next/navigation';
import type { UserRef } from '@/lib/api/contracts';
import { isApiError } from '@/lib/api/errors';
import { serverConfig } from '@/lib/config';
import { getCurrentUser, getDocument, getMentionCandidates } from '@/lib/data/loaders';
import { DocumentView } from './document-view';

/** Only people who can view this page (restrictions and shares included) are offered for @mentions. */
async function mentionCandidates(documentId: string, shareToken?: string): Promise<UserRef[]> {
  try {
    return await getMentionCandidates(documentId, shareToken);
  } catch {
    return [];
  }
}

export async function DocumentPage({ documentId, shareToken, workspaceId }: { documentId: string; shareToken?: string; workspaceId?: string }) {
  let document;
  try {
    document = await getDocument(documentId, shareToken);
  } catch (error) {
    if (isApiError(error, 'NOT_FOUND') || isApiError(error, 'FORBIDDEN')) notFound();
    throw error;
  }
  if (workspaceId && document.workspaceId !== workspaceId) notFound();

  const user = await getCurrentUser();
  const candidates = await mentionCandidates(document.id, shareToken);

  return (
    <DocumentView
      key={`${document.id}:${document.permissions.level}`}
      document={document}
      collabUrl={serverConfig.collabUrl}
      shareToken={shareToken}
      currentUser={{ id: user.id, name: user.name }}
      mentionCandidates={candidates}
    />
  );
}
