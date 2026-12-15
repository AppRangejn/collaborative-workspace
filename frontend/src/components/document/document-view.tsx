'use client';

import type { Editor } from '@tiptap/react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DocumentDetails, PublicationInfo, UserRef } from '@/lib/api/contracts';
import { ConnectionBanner, ConnectionStatus } from '../editor/connection-status';
import { DocumentEditor, TitleInput } from '../editor/document-editor';
import { colorFor, PresenceAvatars, usePresence } from '../editor/presence';
import type { CollabStatus } from '../editor/collab-status';
import { useCollabSession, type CollabConnection } from '../editor/use-collab-session';
import { Alert } from '../ui/alert';
import { Button } from '../ui/button';
import { CommentsPanel } from './comments-panel';
import { SharePanel } from './share-panel';
import { VersionsPanel } from './versions-panel';

type PanelName = 'comments' | 'history' | 'share' | null;

export interface DocumentViewProps {
  document: DocumentDetails;
  collabUrl: string;
  shareToken?: string;
  currentUser: { id: string; name: string };
  mentionCandidates: UserRef[];
}

const LEVEL_LABEL: Record<DocumentDetails['permissions']['level'], string> = {
  NONE: 'No access',
  VIEW: 'View only',
  COMMENT: 'Can comment',
  EDIT: 'Can edit',
};

export function DocumentView(props: DocumentViewProps) {
  const { connection, status } = useCollabSession({ collabUrl: props.collabUrl, documentId: props.document.id, shareToken: props.shareToken });
  if (!connection) {
    return (
      <div className="flex min-h-full flex-col">
        <header className="flex items-center gap-3 border-b border-zinc-200 px-6 py-2">
          <ConnectionStatus status={status} />
        </header>
      </div>
    );
  }
  // Keyed by the doc so a new connection always starts with fresh editor and presence state.
  return <ConnectedDocumentView key={connection.doc.guid} {...props} {...connection} status={status} />;
}

interface ConnectedDocumentViewProps extends DocumentViewProps, CollabConnection {
  status: CollabStatus;
}

function ConnectedDocumentView({ document, shareToken, currentUser, mentionCandidates, doc, provider, status }: ConnectedDocumentViewProps) {
  const router = useRouter();
  const users = usePresence(provider);
  const [panel, setPanel] = useState<PanelName>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [publication, setPublication] = useState<PublicationInfo | null>(document.publication);
  const [error, setError] = useState<string | null>(null);
  const titleTimer = useRef<number | null>(null);

  const closed = status.state === 'closed';
  // While a version is restored the server has closed the socket; typing now would only create edits that land on
  // top of the restored content after the reconnect, so the editor is read-only until the next sync.
  const editable = document.permissions.canEdit && !closed && status.state !== 'restoring';
  const title = doc.getText('title');

  useEffect(() => {
    provider.awareness.setLocalStateField('user', { name: currentUser.name, color: colorFor(currentUser.id) });
  }, [provider, currentUser.id, currentUser.name]);

  useEffect(() => {
    if (status.closeReason === 'permissions-changed') window.location.reload();
    if (status.closeReason === 'deleted' || status.closeReason === 'forbidden') router.refresh();
  }, [status.closeReason, router]);

  useEffect(() => {
    if (!document.permissions.canEdit) return;
    const onTitle = (_event: unknown, transaction: { local: boolean }) => {
      if (!transaction.local) return;
      if (titleTimer.current) window.clearTimeout(titleTimer.current);
      titleTimer.current = window.setTimeout(() => router.refresh(), 4000);
    };
    title.observe(onTitle);
    return () => {
      title.unobserve(onTitle);
      if (titleTimer.current) window.clearTimeout(titleTimer.current);
    };
  }, [title, router, document.permissions.canEdit]);

  const onEditorReady = useCallback((instance: Editor | null) => setEditor(instance), []);
  const toggle = (name: Exclude<PanelName, null>) => setPanel((current) => (current === name ? null : name));

  return (
    <div className="flex min-h-full flex-col lg:flex-row">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center gap-3 border-b border-zinc-200 px-6 py-2">
          <ConnectionStatus status={status} />
          <span className="rounded bg-zinc-100 px-2 py-0.5 text-xs text-zinc-600" data-testid="access-level">
            {LEVEL_LABEL[document.permissions.level]}
          </span>
          {publication && (
            <a href={`/p/${publication.slug}`} target="_blank" rel="noreferrer" className="rounded bg-emerald-50 px-2 py-0.5 text-xs text-emerald-700">
              Published
            </a>
          )}
          <div className="ml-auto flex items-center gap-2">
            <PresenceAvatars users={users} selfClientId={doc.clientID} />
            <Button variant="ghost" size="sm" aria-pressed={panel === 'comments'} onClick={() => toggle('comments')}>
              Comments
            </Button>
            <Button variant="ghost" size="sm" aria-pressed={panel === 'history'} onClick={() => toggle('history')}>
              History
            </Button>
            {document.permissions.canManage && (
              <Button size="sm" aria-pressed={panel === 'share'} onClick={() => toggle('share')}>
                Share
              </Button>
            )}
          </div>
        </header>
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-6 py-10">
          <ConnectionBanner status={status} />
          {!document.permissions.canEdit && (
            <Alert>
              You are viewing this page{document.permissions.canComment ? ' and can leave comments' : ''}. Editing is disabled.
            </Alert>
          )}
          {error && (
            <Alert tone="error">
              <span className="flex items-center justify-between gap-2">
                {error}
                <button type="button" className="text-xs underline" onClick={() => setError(null)}>
                  Dismiss
                </button>
              </span>
            </Alert>
          )}
          <TitleInput text={title} editable={editable} />
          <DocumentEditor
            documentId={document.id}
            doc={doc}
            provider={provider}
            editable={editable}
            user={{ name: currentUser.name, color: colorFor(currentUser.id) }}
            shareToken={shareToken}
            onEditorReady={onEditorReady}
            onError={setError}
          />
        </div>
      </div>
      {panel === 'comments' && (
        <CommentsPanel
          documentId={document.id}
          canComment={document.permissions.canComment && !closed}
          currentUserId={currentUser.id}
          mentionCandidates={mentionCandidates}
          shareToken={shareToken}
          editor={editor}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === 'history' && (
        <VersionsPanel documentId={document.id} canEdit={editable} shareToken={shareToken} onClose={() => setPanel(null)} />
      )}
      {panel === 'share' && document.permissions.canManage && (
        <SharePanel
          documentId={document.id}
          publication={publication}
          provider={provider}
          hasUnsyncedChanges={status.hasUnsyncedChanges}
          restriction={document.permissions.canRestrict ? document.restriction : undefined}
          onRestrictionChange={() => router.refresh()}
          onPublicationChange={(next) => {
            setPublication(next);
            router.refresh();
          }}
          onClose={() => setPanel(null)}
        />
      )}
    </div>
  );
}
