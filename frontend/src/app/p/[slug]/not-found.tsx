export default function PublicPageNotFound() {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-2 px-6 text-center">
      <h1 className="text-2xl font-semibold">This page is not published</h1>
      <p className="text-zinc-600">The link may be outdated or the author has unpublished the page.</p>
    </main>
  );
}
