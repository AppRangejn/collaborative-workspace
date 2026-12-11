'use client';

import { useEffect } from 'react';
import { Button } from '../ui/button';
import { ErrorState } from '../ui/states';

export function ErrorView({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="mx-auto flex min-h-[60vh] max-w-lg items-center px-6">
      <ErrorState
        title="Something went wrong"
        description={
          error.digest
            ? `The page could not be loaded. Reference: ${error.digest}`
            : 'The page could not be loaded. Please try again.'
        }
        action={
          <Button variant="secondary" onClick={reset}>
            Try again
          </Button>
        }
      />
    </main>
  );
}
