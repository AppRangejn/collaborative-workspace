import Link from 'next/link';
import { Suspense } from 'react';
import { logout } from '@/app/(auth)/actions';
import { getCurrentUser, getUnreadCount } from '@/lib/data/loaders';
import { Skeleton } from '../ui/states';

async function UserMenu() {
  const [user, unread] = await Promise.all([getCurrentUser(), getUnreadCount().catch(() => ({ count: 0 }))]);
  return (
    <div className="flex items-center gap-4">
      <Link href="/notifications" className="relative text-sm text-zinc-700 hover:text-zinc-900" aria-label={`Notifications, ${unread.count} unread`}>
        Inbox
        {unread.count > 0 && (
          <span className="absolute -right-3 -top-2 min-w-4 rounded-full bg-red-600 px-1 text-center text-[10px] font-semibold leading-4 text-white">
            {unread.count > 99 ? '99+' : unread.count}
          </span>
        )}
      </Link>
      <span className="hidden text-sm text-zinc-600 sm:inline" title={user.email}>
        {user.name}
      </span>
      <form action={logout}>
        <button type="submit" className="text-sm text-zinc-600 hover:text-zinc-900">
          Sign out
        </button>
      </form>
    </div>
  );
}

export function AppHeader() {
  return (
    <header className="flex h-12 items-center justify-between border-b border-zinc-200 bg-white px-4">
      <Link href="/workspaces" className="font-semibold tracking-tight">
        Collab Docs
      </Link>
      <Suspense fallback={<Skeleton className="h-5 w-40" />}>
        <UserMenu />
      </Suspense>
    </header>
  );
}
