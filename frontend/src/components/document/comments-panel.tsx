'use client';

import type { Editor } from '@tiptap/react';
import { useState } from 'react';
import { browserApi } from '@/lib/api/browser';
import type { Comment, Thread, UserRef } from '@/lib/api/contracts';
import { ApiError, errorMessage } from '@/lib/api/errors';
import { blockExcerpt, currentBlockId } from '../editor/document-editor';
import { useResource } from '../hooks/use-resource';
import { Alert } from '../ui/alert';
import { Button } from '../ui/button';
import { formatDateTime } from '../ui/format';
import { EmptyState, ErrorState, SkeletonList } from '../ui/states';
import { Panel } from './panel';

interface CommentsPanelProps {
  documentId: string;
  canComment: boolean;
  currentUserId: string;
  mentionCandidates: UserRef[];
  shareToken?: string;
  editor: Editor | null;
  onClose: () => void;
}

function Composer({
  placeholder,
  mentionCandidates,
  onSubmit,
}: {
  placeholder: string;
  mentionCandidates: UserRef[];
  onSubmit: (body: string, mentionedUserIds: string[]) => Promise<void>;
}) {
  const [body, setBody] = useState('');
  const [mentions, setMentions] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!body.trim()) return;
    setPending(true);
    setError(null);
    try {
      await onSubmit(body.trim(), mentions);
      setBody('');
      setMentions([]);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPending(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-2">
      <textarea
        value={body}
        onChange={(event) => setBody(event.target.value)}
        placeholder={placeholder}
        maxLength={10000}
        rows={3}
        aria-label={placeholder}
        className="w-full rounded-md border border-zinc-300 p-2 text-sm focus:border-zinc-900 focus:outline-none"
      />
      {mentionCandidates.length > 0 && (
        <details className="text-xs text-zinc-600">
          <summary className="cursor-pointer select-none">Mention people{mentions.length > 0 ? ` (${mentions.length})` : ''}</summary>
          <ul className="mt-1 flex max-h-32 flex-col gap-1 overflow-y-auto">
            {mentionCandidates.map((candidate) => (
              <li key={candidate.id}>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={mentions.includes(candidate.id)}
                    onChange={(event) =>
                      setMentions((current) =>
                        event.target.checked ? [...current, candidate.id] : current.filter((id) => id !== candidate.id),
                      )
                    }
                  />
                  @{candidate.name}
                </label>
              </li>
            ))}
          </ul>
        </details>
      )}
      {error && <Alert tone="error">{error}</Alert>}
      <div className="flex justify-end">
        <Button type="submit" size="sm" pending={pending} disabled={!body.trim()}>
          Send
        </Button>
      </div>
    </form>
  );
}

function CommentItem({ comment, canDelete, onDelete }: { comment: Comment; canDelete: boolean; onDelete: () => void }) {
  return (
    <li className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-medium">{comment.author?.name ?? 'Deleted user'}</span>
        <time className="text-xs text-zinc-400" dateTime={comment.createdAt}>
          {formatDateTime(comment.createdAt)}
        </time>
      </div>
      <p className={comment.deleted ? 'text-sm italic text-zinc-400' : 'whitespace-pre-wrap text-sm text-zinc-700'}>
        {comment.deleted ? 'Comment deleted' : comment.body}
      </p>
      {comment.mentions.length > 0 && (
        <p className="text-xs text-zinc-500">Mentioned: {comment.mentions.map((m) => `@${m.name}`).join(', ')}</p>
      )}
      {canDelete && !comment.deleted && (
        <button type="button" className="self-start text-xs text-zinc-500 hover:text-red-600" onClick={onDelete}>
          Delete
        </button>
      )}
    </li>
  );
}

export function CommentsPanel({ documentId, canComment, currentUserId, mentionCandidates, shareToken, editor, onClose }: CommentsPanelProps) {
  const threads = useResource(
    (signal) => browserApi.get<Thread[]>(`/documents/${documentId}/threads`, { shareToken, signal }),
    [documentId, shareToken],
  );
  const [actionError, setActionError] = useState<string | null>(null);
  const [showResolved, setShowResolved] = useState(false);

  const act = async (operation: () => Promise<unknown>) => {
    setActionError(null);
    try {
      await operation();
      threads.reload();
    } catch (error) {
      setActionError(errorMessage(error));
    }
  };

  const createThread = async (body: string, mentionedUserIds: string[]) => {
    const blockId = currentBlockId(editor);
    if (!blockId) throw new ApiError(400, { code: 'VALIDATION_FAILED', message: 'Place the cursor in a block to comment on it.' });
    await browserApi.post(`/documents/${documentId}/threads`, { blockId, body, mentionedUserIds }, { shareToken });
    threads.reload();
  };

  const visible = (threads.data ?? []).filter((thread) => showResolved || !thread.resolvedAt);

  return (
    <Panel title="Comments" onClose={onClose}>
      <div className="flex flex-col gap-4">
        {canComment ? (
          <Composer placeholder="Comment on the block under the cursor…" mentionCandidates={mentionCandidates} onSubmit={createThread} />
        ) : (
          <Alert>You can read comments but not add them on this page.</Alert>
        )}
        {actionError && <Alert tone="error">{actionError}</Alert>}
        <label className="flex items-center gap-2 text-xs text-zinc-600">
          <input type="checkbox" checked={showResolved} onChange={(event) => setShowResolved(event.target.checked)} />
          Show resolved
        </label>
        {threads.status === 'loading' && !threads.data && <SkeletonList rows={3} label="Loading comments" />}
        {threads.status === 'error' && (
          <ErrorState title="Comments failed to load" description={threads.error} action={<Button variant="secondary" size="sm" onClick={threads.reload}>Retry</Button>} />
        )}
        {threads.data && visible.length === 0 && <EmptyState title="No comments yet" description="Select a block and start a discussion." />}
        <ul className="flex flex-col gap-4">
          {visible.map((thread) => (
            <li key={thread.id} className="rounded-md border border-zinc-200 p-3">
              <p className="mb-2 truncate border-l-2 border-amber-400 pl-2 text-xs text-zinc-500">
                {blockExcerpt(editor, thread.blockId) || 'Block was removed'}
              </p>
              <ul className="flex flex-col gap-3">
                {thread.comments.map((comment) => (
                  <CommentItem
                    key={comment.id}
                    comment={comment}
                    canDelete={comment.author?.id === currentUserId}
                    onDelete={() => void act(() => browserApi.delete(`/comments/${comment.id}`, { shareToken }))}
                  />
                ))}
              </ul>
              {canComment && !thread.resolvedAt && (
                <div className="mt-3 border-t border-zinc-100 pt-3">
                  <Composer
                    placeholder="Reply…"
                    mentionCandidates={mentionCandidates}
                    onSubmit={async (body, mentionedUserIds) => {
                      await browserApi.post(`/threads/${thread.id}/comments`, { body, mentionedUserIds }, { shareToken });
                      threads.reload();
                    }}
                  />
                </div>
              )}
              {canComment && (
                <div className="mt-2 flex justify-end">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      void act(() => browserApi.post(`/threads/${thread.id}/${thread.resolvedAt ? 'reopen' : 'resolve'}`, undefined, { shareToken }))
                    }
                  >
                    {thread.resolvedAt ? 'Reopen' : 'Resolve'}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}
