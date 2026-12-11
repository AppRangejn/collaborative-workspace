'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '@/lib/api/errors';

export type Resource<T> =
  | { status: 'loading'; data: T | null; error: null; reload: () => void }
  | { status: 'ready'; data: T; error: null; reload: () => void }
  | { status: 'error'; data: T | null; error: string; reload: () => void };

interface Settled<T> {
  key: string | null;
  data: T | null;
  error: string | null;
}

export function useResource<T>(loader: (signal: AbortSignal) => Promise<T>, deps: ReadonlyArray<string | number | boolean | null | undefined>): Resource<T> {
  const [version, setVersion] = useState(0);
  const key = JSON.stringify([version, ...deps]);
  const [settled, setSettled] = useState<Settled<T>>({ key: null, data: null, error: null });
  const loaderRef = useRef(loader);

  useEffect(() => {
    loaderRef.current = loader;
  });

  useEffect(() => {
    const controller = new AbortController();
    loaderRef
      .current(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setSettled({ key, data, error: null });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setSettled((previous) => ({ key, data: previous.data, error: errorMessage(error) }));
      });
    return () => controller.abort();
  }, [key]);

  const reload = useCallback(() => setVersion((value) => value + 1), []);

  if (settled.key !== key) return { status: 'loading', data: settled.data, error: null, reload };
  if (settled.error !== null) return { status: 'error', data: settled.data, error: settled.error, reload };
  return { status: 'ready', data: settled.data as T, error: null, reload };
}
