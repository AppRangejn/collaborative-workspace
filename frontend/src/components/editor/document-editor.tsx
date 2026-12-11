'use client';

import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Placeholder } from '@tiptap/extensions';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { WebsocketProvider } from 'y-websocket';
import type * as Y from 'yjs';
import { browserApi } from '@/lib/api/browser';
import type { AttachmentMimeType, AttachmentUpload } from '@/lib/api/contracts';
import { errorMessage } from '@/lib/api/errors';
import { AttachmentImage } from './attachment-image';
import { StableSelection } from './stable-selection';
import { BlockId } from './block-id';
import { applyTextChange } from './title-binding';
import { Toolbar } from './toolbar';

const ALLOWED_IMAGES: readonly AttachmentMimeType[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

interface DocumentEditorProps {
  documentId: string;
  doc: Y.Doc;
  provider: WebsocketProvider;
  editable: boolean;
  user: { name: string; color: string };
  shareToken?: string;
  onEditorReady?: (editor: Editor | null) => void;
  onError: (message: string) => void;
}

export function useYText(text: Y.Text): string {
  return useSyncExternalStore(
    (notify) => {
      text.observe(notify);
      return () => text.unobserve(notify);
    },
    () => text.toJSON(),
    () => '',
  );
}

export function TitleInput({ text, editable }: { text: Y.Text; editable: boolean }) {
  const value = useYText(text);
  return (
    <input
      aria-label="Page title"
      value={value}
      readOnly={!editable}
      maxLength={500}
      placeholder="Untitled"
      onChange={(event) => applyTextChange(text, event.target.value)}
      className="w-full border-none bg-transparent text-4xl font-bold tracking-tight text-zinc-900 placeholder:text-zinc-300 focus:outline-none read-only:cursor-default"
    />
  );
}

export function DocumentEditor({ documentId, doc, provider, editable, user, shareToken, onEditorReady, onError }: DocumentEditorProps) {
  const [uploading, setUploading] = useState(false);

  const editor = useEditor(
    {
      immediatelyRender: false,
      editable,
      extensions: [
        StarterKit.configure({
          undoRedo: false,
          heading: { levels: [1, 2, 3] },
          orderedList: false,
          blockquote: false,
          horizontalRule: false,
          link: { openOnClick: !editable, autolink: true, protocols: ['mailto'], defaultProtocol: 'https' },
        }),
        TaskList,
        TaskItem.configure({ nested: true }),
        AttachmentImage.configure({
          resolveSrc: (attachmentId) =>
            `/api/attachments/${attachmentId}${shareToken ? `?share=${encodeURIComponent(shareToken)}` : ''}`,
        }),
        BlockId,
        Placeholder.configure({ placeholder: editable ? 'Start writing…' : '' }),
        Collaboration.configure({ document: doc, field: 'content' }),
        CollaborationCaret.configure({ provider, user }),
        StableSelection,
      ],
      editorProps: {
        attributes: { class: 'tiptap', 'aria-label': 'Page content', 'data-testid': 'document-editor' },
      },
    },
    [doc, provider],
  );

  useEffect(() => {
    editor?.setEditable(editable);
  }, [editor, editable]);

  useEffect(() => {
    onEditorReady?.(editor);
    return () => onEditorReady?.(null);
  }, [editor, onEditorReady]);

  const uploadImage = async (file: File) => {
    if (!editor) return;
    if (!(ALLOWED_IMAGES as readonly string[]).includes(file.type)) {
      onError('Only PNG, JPEG, GIF and WebP images can be added.');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      onError('Images must be 10 MB or smaller.');
      return;
    }
    setUploading(true);
    try {
      const upload = await browserApi.post<AttachmentUpload>(
        `/documents/${documentId}/attachments`,
        { fileName: file.name.slice(0, 255), mimeType: file.type, sizeBytes: file.size },
        { shareToken },
      );
      const stored = await fetch(upload.uploadUrl, { method: 'PUT', headers: upload.uploadHeaders, body: file });
      if (!stored.ok) throw new Error(`Upload failed with HTTP ${stored.status}`);
      await browserApi.post(`/attachments/${upload.attachment.id}/complete`, undefined, { shareToken });
      editor
        .chain()
        .focus()
        .insertContent({ type: 'image', attrs: { attachmentId: upload.attachment.id, alt: file.name.replace(/\.[^.]+$/, '') } })
        .run();
    } catch (error) {
      onError(error instanceof Error && !('code' in error) ? 'The image could not be uploaded.' : errorMessage(error));
    } finally {
      setUploading(false);
    }
  };

  if (!editor) {
    return <div className="min-h-[50vh] animate-pulse rounded-md bg-zinc-50" aria-busy aria-label="Loading editor" />;
  }

  return (
    <div className="flex flex-col gap-4">
      {editable && <Toolbar editor={editor} uploading={uploading} onImage={(file) => void uploadImage(file)} />}
      <EditorContent editor={editor} />
    </div>
  );
}

export function currentBlockId(editor: Editor | null): string | null {
  if (!editor) return null;
  const { $from } = editor.state.selection;
  if ($from.depth < 1) return null;
  const id = $from.node(1).attrs.blockId as unknown;
  return typeof id === 'string' ? id : null;
}

export function blockExcerpt(editor: Editor | null, blockId: string): string | null {
  if (!editor) return null;
  let excerpt: string | null = null;
  editor.state.doc.forEach((node) => {
    if (excerpt === null && node.attrs.blockId === blockId) excerpt = node.textContent.slice(0, 120);
  });
  return excerpt;
}
