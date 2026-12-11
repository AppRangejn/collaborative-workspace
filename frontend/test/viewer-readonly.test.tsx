import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Awareness } from 'y-protocols/awareness';
import type { WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';
import { DocumentEditor, TitleInput } from '@/components/editor/document-editor';

vi.mock('server-only', () => ({}));

function setup(editable: boolean) {
  const doc = new Y.Doc();
  doc.getText('title').insert(0, 'Plan');
  const provider = { awareness: new Awareness(doc) } as unknown as WebsocketProvider;
  render(
    <>
      <TitleInput text={doc.getText('title')} editable={editable} />
      <DocumentEditor documentId="doc-1" doc={doc} provider={provider} editable={editable} user={{ name: 'Ann', color: '#000' }} onError={() => undefined} />
    </>,
  );
  return doc;
}

describe('document editor permissions in the UI', () => {
  it('a Viewer gets a read-only title, no toolbar and a non-editable content area', async () => {
    setup(false);
    const content = await screen.findByTestId('document-editor');
    await waitFor(() => expect(content).toHaveAttribute('contenteditable', 'false'));
    expect(screen.getByRole('textbox', { name: 'Page title' })).toHaveAttribute('readonly');
    expect(screen.queryByRole('toolbar', { name: 'Formatting' })).toBeNull();
  });

  it('an Editor gets an editable title, the toolbar and an editable content area', async () => {
    setup(true);
    const content = await screen.findByTestId('document-editor');
    await waitFor(() => expect(content).toHaveAttribute('contenteditable', 'true'));
    expect(screen.getByRole('textbox', { name: 'Page title' })).not.toHaveAttribute('readonly');
    expect(screen.getByRole('toolbar', { name: 'Formatting' })).toBeInTheDocument();
  });
});
