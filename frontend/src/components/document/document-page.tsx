import { notFound } from 'next/navigation';
import type { UserRef } from '@/lib/api/contracts';
import { isApiError } from '@/lib/api/errors';
import { readAccessToken } from '@/lib/auth/session';
import { serverConfig } from '@/lib/config';
import { getCurrentUser, getDocument, getMembers } from '@/lib/data/loaders';
import { DocumentView } from './document-view';

async function mentionCandidates(workspaceId: string, selfId: string): Promise<UserRef[]> {
  try {
    const members = await getMembers(workspaceId);
    return members.filter((member) => member.user.id !== selfId).map((member) => ({ id: member.user.id, name: member.user.name }));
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

  const [user, token] = await Promise.all([getCurrentUser(), readAccessToken()]);
  const candidates = await mentionCandidates(document.workspaceId, user.id);

  return (
    <DocumentView
      key={`${document.id}:${document.permissions.level}`}
      document={document}
      collabUrl={serverConfig.collabUrl}
      socketToken={token ?? ''}
      shareToken={shareToken}
      currentUser={{ id: user.id, name: user.name }}
      mentionCandidates={candidates}
    />
  );
}
