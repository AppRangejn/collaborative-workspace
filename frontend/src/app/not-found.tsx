import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-3 px-6 text-center">
      <p className="text-sm font-medium text-zinc-500">404</p>
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <p className="text-zinc-600">It may have been removed, unpublished, or you might not have access to it.</p>
      <Link href="/workspaces" className="text-sm font-medium text-zinc-900 underline underline-offset-4">
        Go to your workspaces
      </Link>
    </main>
  );
}
