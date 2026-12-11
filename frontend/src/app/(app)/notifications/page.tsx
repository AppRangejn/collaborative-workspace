import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { ActionButton } from '@/components/shell/action-button';
import { formatDateTime } from '@/components/ui/format';
import { EmptyState, SkeletonList } from '@/components/ui/states';
import type { Notification } from '@/lib/api/contracts';
import { getNotifications } from '@/lib/data/loaders';
import { markAllNotificationsRead, markNotificationRead } from '../actions';

export const metadata: Metadata = { title: 'Inbox' };

function describe(notification: Notification): { text: string; href: string | null } {
  const actor = notification.actor?.name ?? 'Someone';
  const doc = notification.documentId ? `/d/${notification.documentId}` : null;
  switch (notification.type) {
    case 'MENTION':
      return { text: `${actor} mentioned you in “${notification.payload.documentTitle}”: ${notification.payload.excerpt}`, href: doc };
    case 'COMMENT_REPLY':
      return { text: `${actor} replied in “${notification.payload.documentTitle}”: ${notification.payload.excerpt}`, href: doc };
    case 'DOCUMENT_SHARED':
      return { text: `${actor} shared “${notification.payload.documentTitle}” with you (${notification.payload.level.toLowerCase()})`, href: doc };
    case 'WORKSPACE_INVITATION':
      return { text: `${actor} invited you to ${notification.payload.workspaceName}`, href: '/workspaces' };
  }
}

async function Inbox() {
  const notifications = await getNotifications();
  if (notifications.length === 0) return <EmptyState title="You are all caught up" description="Mentions, replies and invitations will show up here." />;
  return (
    <ul className="flex flex-col divide-y divide-zinc-100 rounded-lg border border-zinc-200">
      {notifications.map((notification) => {
        const view = describe(notification);
        return (
          <li key={notification.id} className={`flex items-start gap-3 px-4 py-3 ${notification.readAt ? '' : 'bg-blue-50/50'}`}>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              {view.href ? (
                <Link href={view.href} className="text-sm hover:underline">
                  {view.text}
                </Link>
              ) : (
                <span className="text-sm">{view.text}</span>
              )}
              <time className="text-xs text-zinc-500" dateTime={notification.createdAt}>
                {formatDateTime(notification.createdAt)}
              </time>
            </div>
            {!notification.readAt && (
              <ActionButton size="sm" variant="ghost" action={markNotificationRead.bind(null, notification.id)}>
                Mark read
              </ActionButton>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export default function NotificationsPage() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-10">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Inbox</h1>
        <ActionButton size="sm" variant="secondary" action={markAllNotificationsRead}>
          Mark all as read
        </ActionButton>
      </div>
      <Suspense fallback={<SkeletonList rows={5} label="Loading notifications" />}>
        <Inbox />
      </Suspense>
    </main>
  );
}
