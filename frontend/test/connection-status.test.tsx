import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { describeStatus, closeReasonFromCode, type CollabStatus } from '@/components/editor/collab-status';
import { ConnectionBanner, ConnectionStatus } from '@/components/editor/connection-status';

const status = (patch: Partial<CollabStatus>): CollabStatus => ({ state: 'synced', closeReason: null, hasUnsyncedChanges: false, ...patch });

describe('collaboration status', () => {
  it('maps server close codes', () => {
    expect(closeReasonFromCode(4410)).toBe('deleted');
    expect(closeReasonFromCode(4403)).toBe('forbidden');
    expect(closeReasonFromCode(4409)).toBe('permissions-changed');
    expect(closeReasonFromCode(1006)).toBe('other');
    expect(closeReasonFromCode(4413)).toBe('too-large');
    expect(closeReasonFromCode(4529)).toBe('other');
  });

  it('explains a page that hit its size limit', () => {
    expect(describeStatus(status({ state: 'closed', closeReason: 'too-large' }))).toMatchObject({ label: 'Page too large', tone: 'error' });
  });

  it('shows saved, saving and offline states', () => {
    expect(describeStatus(status({})).label).toBe('Saved');
    expect(describeStatus(status({ hasUnsyncedChanges: true })).label).toBe('Saving…');
    expect(describeStatus(status({ state: 'offline', hasUnsyncedChanges: true }))).toMatchObject({ label: 'Offline', tone: 'warn' });
  });

  it('renders an offline indicator and a banner about unsynced changes', () => {
    render(
      <>
        <ConnectionStatus status={status({ state: 'offline', hasUnsyncedChanges: true })} />
        <ConnectionBanner status={status({ state: 'offline', hasUnsyncedChanges: true })} />
      </>,
    );
    expect(screen.getByText('Offline')).toBeInTheDocument();
    expect(screen.getByText(/not saved yet/)).toBeInTheDocument();
  });

  it('explains that a page was deleted while it was open', () => {
    render(<ConnectionBanner status={status({ state: 'closed', closeReason: 'deleted' })} />);
    expect(screen.getByRole('alert')).toHaveTextContent(/moved to trash/);
  });

  it('renders no banner while everything is synced', () => {
    const { container } = render(<ConnectionBanner status={status({})} />);
    expect(container).toBeEmptyDOMElement();
  });
});
