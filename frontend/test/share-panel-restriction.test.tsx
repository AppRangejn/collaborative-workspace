import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebsocketProvider } from 'y-websocket';
import { SharePanel } from '@/components/document/share-panel';
import type { MemberAccess } from '@/lib/api/contracts';

const api = vi.hoisted(() => ({
  get: vi.fn<() => Promise<unknown[]>>(async () => []),
  put: vi.fn<(path: string, body: unknown) => Promise<MemberAccess>>(async () => ({ memberAccess: 'NONE', inheritedMemberAccess: 'NONE' })),
  post: vi.fn<() => Promise<unknown>>(),
  delete: vi.fn<() => Promise<void>>(),
}));

vi.mock('@/lib/api/browser', () => ({ browserApi: api }));

const props = {
  documentId: 'doc-1',
  publication: null,
  provider: {} as WebsocketProvider,
  hasUnsyncedChanges: false,
  onPublicationChange: () => undefined,
  onClose: () => undefined,
};

beforeEach(() => vi.clearAllMocks());

describe('restricting a page in the share panel', () => {
  it('is not offered to people who cannot restrict (no restriction passed)', () => {
    render(<SharePanel {...props} />);
    expect(screen.queryByRole('combobox', { name: 'Workspace member access' })).toBeNull();
  });

  it('owners and admins can make a page private for workspace members', async () => {
    const onRestrictionChange = vi.fn<(restriction: MemberAccess) => void>();
    render(
      <SharePanel {...props} restriction={{ memberAccess: null, inheritedMemberAccess: null }} onRestrictionChange={onRestrictionChange} />,
    );
    const select = screen.getByRole('combobox', { name: 'Workspace member access' });
    expect(select).toHaveValue('ROLE');

    fireEvent.change(select, { target: { value: 'NONE' } });

    await waitFor(() => expect(onRestrictionChange).toHaveBeenCalledWith({ memberAccess: 'NONE', inheritedMemberAccess: 'NONE' }));
    expect(api.put).toHaveBeenCalledWith('/documents/doc-1/member-access', { memberAccess: 'NONE' });
    expect(select).toHaveValue('NONE');
  });

  it('explains a restriction inherited from a parent page', () => {
    render(<SharePanel {...props} restriction={{ memberAccess: null, inheritedMemberAccess: 'VIEW' }} />);
    expect(screen.getByTestId('inherited-restriction')).toHaveTextContent('can view at most');
  });
});
