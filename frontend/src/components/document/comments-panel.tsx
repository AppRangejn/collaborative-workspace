'use client';

import type { Editor } from '@tiptap/react';
import { Fragment, useId, useLayoutEffect, useRef, useState } from 'react';
import { browserApi } from '@/lib/api/browser';
import type { Comment, Thread, UserRef } from '@/lib/api/contracts';
import { ApiError, errorMessage } from '@/lib/api/errors';
import { blockExcerpt, currentBlockId } from '../editor/document-editor';
import { useResource } from '../hooks/use-resource';
import { Alert } from '../ui/alert';
import { Button } from '../ui/button';
import { formatDateTime } from '../ui/format';
import { EmptyState, ErrorState, SkeletonList } from '../ui/states';
import { activeMentionQuery, filterCandidates, insertMention, resolveMentions, splitMentions, type MentionQuery } from './mentions';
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

export function Composer({
  placeholder,
  mentionCandidates,
  onSubmit,
}: {
  placeholder: string;
  mentionCandidates: UserRef[];
  onSubmit: (body: string, mentionedUserIds: string[]) => Promise<void>;
}) {
  const textarea = useRef<HTMLTextAreaElement>(null);
  /** Caret position to restore after the next render, set when a mention is inserted. */
  const caretAfterRender = useRef<number | null>(null);
  const listId = useId();
  const [body, setBody] = useState('');
  const [picked, setPicked] = useState<UserRef[]>([]);
  const [query, setQuery] = useState<MentionQuery | null>(null);
  const [highlighted, setHighlighted] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const suggestions = query ? filterCandidates(mentionCandidates, query.query) : [];
  const open = suggestions.length > 0;
  const known = [...picked, ...mentionCandidates.filter((candidate) => !picked.some((user) => user.id === candidate.id))];
  const mentioned = resolveMentions(body, known);

  const track = (text: string, caret: number) => {
    setBody(text);
    setQuery(activeMentionQuery(text, caret));
    setHighlighted(0);
  };

  const choose = (user: UserRef) => {
    const element = textarea.current;
    if (!query || !element) return;
    const edit = insertMention(body, query, element.selectionStart, user);
    setBody(edit.text);
    setPicked((current) => (current.some((existing) => existing.id === user.id) ? current : [...current, user]));
    setQuery(null);
    caretAfterRender.current = edit.caret;
  };

  // Places the caret right after an inserted mention. This must run in the same commit that writes the new value
  // (React moves the caret to the end when it sets a controlled value), before the browser handles the next key.
  // A requestAnimationFrame here ran late (frames are throttled in background tabs and under load), after the user
  // had typed on, and jumped the caret back behind the mention: "@Reviewer before launch" became "@Reviewer unchbefore la".
  useLayoutEffect(() => {
    const caret = caretAfterRender.current;
    const element = textarea.current;
    if (caret === null || !element) return;
    caretAfterRender.current = null;
    element.focus();
    element.setSelectionRange(caret, caret);
  });

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!open) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setHighlighted((current) => (current + step + suggestions.length) % suggestions.length);
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      const user = suggestions[highlighted];
      if (user) choose(user);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setQuery(null);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!body.trim()) return;
    setPending(true);
    setError(null);
    try {
      await onSubmit(body.trim(), mentioned);
      setBody('');
      setPicked([]);
      setQuery(null);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPending(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-2">
      <div className="relative">
        <textarea
          ref={textarea}
          value={body}
          onChange={(event) => track(event.target.value, event.target.selectionStart)}
          onSelect={(event) => setQuery(activeMentionQuery(event.currentTarget.value, event.currentTarget.selectionStart))}
          onKeyDown={onKeyDown}
          onBlur={() => setQuery(null)}
          placeholder={placeholder}
          maxLength={10000}
          rows={3}
          aria-label={placeholder}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={open ? `${listId}-${highlighted}` : undefined}
          className="w-full rounded-md border border-zinc-300 p-2 text-sm focus:border-zinc-900 focus:outline-none"
        />
        {open && (
          <div
            id={listId}
            role="listbox"
            aria-label="Mention suggestions"
            className="absolute left-0 right-0 top-full z-20 mt-1 max-h-48 overflow-y-auto rounded-md border border-zinc-200 bg-white py-1 shadow-lg"
          >
            {suggestions.map((user, index) => (
              <div
                key={user.id}
                id={`${listId}-${index}`}
                role="option"
                tabIndex={-1}
                aria-selected={index === highlighted}
                onMouseDown={(event) => {
                  event.preventDefault();
                  choose(user);
                }}
                onMouseEnter={() => setHighlighted(index)}
                className={index === highlighted ? 'cursor-pointer bg-zinc-100 px-3 py-1.5 text-sm' : 'cursor-pointer px-3 py-1.5 text-sm'}
              >
                @{user.name}
              </div>
            ))}
          </div>
        )}
      </div>
      {error && <Alert tone="error">{error}</Alert>}
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-zinc-500">
          {mentioned.length > 0
            ? `Will notify ${mentioned.length} ${mentioned.length === 1 ? 'person' : 'people'}`
            : mentionCandidates.length > 0
              ? 'Type @ to mention someone'
              : ''}
        </span>
        <Button type="submit" size="sm" pending={pending} disabled={!body.trim()}>
          Send
        </Button>
      </div>
    </form>
  );
}

function CommentBody({ comment }: { comment: Comment }) {
  return (
    <p className="whitespace-pre-wrap text-sm text-zinc-700">
      {splitMentions(comment.body, comment.mentions).map((segment, index) =>
        segment.kind === 'mention' ? (
          <span key={index} className="rounded bg-blue-50 px-0.5 font-medium text-blue-700">
            {segment.text}
          </span>
        ) : (
          <Fragment key={index}>{segment.text}</Fragment>
        ),
      )}
    </p>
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
      {comment.deleted ? <p className="text-sm italic text-zinc-400">Comment deleted</p> : <CommentBody comment={comment} />}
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
