'use client';

import { useActionState, useEffect, useRef } from 'react';
import type { ActionResult } from '@/lib/api/action-result';
import { Alert } from '../ui/alert';

interface ActionFormProps<T> {
  action: (previous: ActionResult<T> | null, formData: FormData) => Promise<ActionResult<T>>;
  children: React.ReactNode;
  className?: string;
  resetOnSuccess?: boolean;
}

export function ActionForm<T>({ action, children, className, resetOnSuccess = false }: ActionFormProps<T>) {
  const [state, formAction] = useActionState(action, null);
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state?.ok && resetOnSuccess) form.current?.reset();
  }, [state, resetOnSuccess]);

  return (
    <form ref={form} action={formAction} className={className}>
      {children}
      {state && !state.ok && (
        <Alert tone="error" className="mt-2">
          {state.error}
        </Alert>
      )}
      {state?.ok && state.message && (
        <Alert tone="success" className="mt-2">
          {state.message}
        </Alert>
      )}
    </form>
  );
}
