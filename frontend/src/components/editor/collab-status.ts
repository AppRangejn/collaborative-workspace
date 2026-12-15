export type ConnectionState = 'connecting' | 'synced' | 'offline' | 'restoring' | 'closed';

/**
 * The server closes every socket of a page with this code while a version is being restored, and refuses new ones
 * until it is done. It is outside 4400-4499 on purpose: y-websocket reconnects on its own, and the first full sync
 * after the restore brings the restored content (edits not sent yet are merged on top of it).
 */
export const RESTORING_CLOSE_CODE = 4503;

export type CloseReason = 'unauthorized' | 'forbidden' | 'not-found' | 'deleted' | 'permissions-changed' | 'too-large' | 'other';

export const CLOSE_CODES: Readonly<Record<number, CloseReason>> = {
  4401: 'unauthorized',
  4403: 'forbidden',
  4404: 'not-found',
  4409: 'permissions-changed',
  4410: 'deleted',
  4413: 'too-large',
};

export const closeReasonFromCode = (code: number): CloseReason => CLOSE_CODES[code] ?? 'other';

export interface CollabStatus {
  state: ConnectionState;
  closeReason: CloseReason | null;
  hasUnsyncedChanges: boolean;
}

export function describeStatus(status: CollabStatus): { label: string; tone: 'ok' | 'warn' | 'error' | 'muted'; detail?: string } {
  if (status.state === 'closed') {
    switch (status.closeReason) {
      case 'deleted':
        return { label: 'Deleted', tone: 'error', detail: 'This page was moved to trash by another member.' };
      case 'forbidden':
      case 'not-found':
        return { label: 'Access revoked', tone: 'error', detail: 'You no longer have access to this page.' };
      case 'permissions-changed':
        return { label: 'Permissions changed', tone: 'warn', detail: 'Your access level changed. Reloading…' };
      case 'too-large':
        return {
          label: 'Page too large',
          tone: 'error',
          detail: 'This page reached its size limit, so the last change was not saved. Split it into subpages to keep editing.',
        };
      case 'unauthorized':
        return { label: 'Signed out', tone: 'error', detail: 'Your session expired. Sign in again to keep editing.' };
      default:
        return { label: 'Disconnected', tone: 'error' };
    }
  }
  if (status.state === 'offline') {
    return {
      label: 'Offline',
      tone: 'warn',
      detail: status.hasUnsyncedChanges
        ? 'You have changes that are not saved yet. They will sync automatically when the connection is back.'
        : 'Changes will sync when the connection is back.',
    };
  }
  if (status.state === 'restoring') {
    return { label: 'Restoring version…', tone: 'warn', detail: 'A previous version of this page is being restored. Editing resumes in a moment.' };
  }
  if (status.state === 'connecting') return { label: 'Connecting…', tone: 'muted' };
  if (status.hasUnsyncedChanges) return { label: 'Saving…', tone: 'muted' };
  return { label: 'Saved', tone: 'ok' };
}
