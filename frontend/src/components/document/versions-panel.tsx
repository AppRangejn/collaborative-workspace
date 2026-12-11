'use client';

import { useState } from 'react';
import { browserApi } from '@/lib/api/browser';
import type { Version, VersionContent } from '@/lib/api/contracts';
import { errorMessage } from '@/lib/api/errors';
import { BlockRenderer } from '../content/block-renderer';
import { useResource } from '../hooks/use-resource';
import { Alert } from '../ui/alert';
import { Button } from '../ui/button';
import { formatDateTime } from '../ui/format';
import { EmptyState, ErrorState, SkeletonList, Spinner } from '../ui/states';
import { Panel } from './panel';

const REASONS: Record<Version['reason'], string> = {
  AUTO: 'Autosave',
  MANUAL: 'Saved version',
  BEFORE_RESTORE: 'Before restore',
};

export function VersionsPanel({ documentId, canEdit, shareToken, onClose }: { documentId: string; canEdit: boolean; shareToken?: string; onClose: () => void }) {
  const versions = useResource(
    (signal) => browserApi.get<Version[]>(`/documents/${documentId}/versions`, { shareToken, signal }),
    [documentId, shareToken],
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [preview, setPreview] = useState<VersionContent | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);

  const open = async (id: string) => {
    setSelected(id);
    setPreview(null);
    try {
      setPreview(await browserApi.get<VersionContent>(`/documents/${documentId}/versions/${id}`, { shareToken }));
    } catch (error) {
      setMessage({ tone: 'error', text: errorMessage(error) });
    }
  };

  const run = async (key: string, operation: () => Promise<unknown>, success: string) => {
    setBusy(key);
    setMessage(null);
    try {
      await operation();
      setMessage({ tone: 'success', text: success });
      versions.reload();
    } catch (error) {
      setMessage({ tone: 'error', text: errorMessage(error) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Panel title="Version history" onClose={onClose}>
      <div className="flex flex-col gap-3">
        {canEdit && (
          <Button
            variant="secondary"
            size="sm"
            pending={busy === 'snapshot'}
            onClick={() => void run('snapshot', () => browserApi.post(`/documents/${documentId}/versions`, undefined, { shareToken }), 'Version saved.')}
          >
            Save current version
          </Button>
        )}
        {message && <Alert tone={message.tone}>{message.text}</Alert>}
        {versions.status === 'loading' && !versions.data && <SkeletonList rows={4} label="Loading versions" />}
        {versions.status === 'error' && <ErrorState title="Versions failed to load" description={versions.error} />}
        {versions.data?.length === 0 && <EmptyState title="No versions yet" description="Versions are saved automatically while people edit." />}
        <ul className="flex flex-col gap-1">
          {versions.data?.map((version) => (
            <li key={version.id}>
              <button
                type="button"
                onClick={() => void open(version.id)}
                aria-current={selected === version.id}
                className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-zinc-100 aria-[current=true]:bg-zinc-100"
              >
                <span className="block font-medium">{formatDateTime(version.createdAt)}</span>
                <span className="block text-xs text-zinc-500">
                  {REASONS[version.reason]}
                  {version.createdBy ? ` · ${version.createdBy.name}` : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {selected && (
          <section className="mt-2 rounded-md border border-zinc-200 p-3" aria-label="Version preview">
            {!preview ? (
              <Spinner label="Loading version" />
            ) : (
              <>
                <h3 className="mb-2 font-semibold">{preview.title || 'Untitled'}</h3>
                <div className="max-h-80 overflow-y-auto text-sm">
                  <BlockRenderer blocks={preview.blocks} imageSrc={(id) => `/api/attachments/${id}`} />
                </div>
                {canEdit && (
                  <Button
                    className="mt-3"
                    size="sm"
                    pending={busy === 'restore'}
                    onClick={() =>
                      void run(
                        'restore',
                        () => browserApi.post(`/documents/${documentId}/versions/${preview.id}/restore`, undefined, { shareToken }),
                        'Version restored. Everyone on the page sees the restored content.',
                      )
                    }
                  >
                    Restore this version
                  </Button>
                )}
              </>
            )}
          </section>
        )}
      </div>
    </Panel>
  );
}
