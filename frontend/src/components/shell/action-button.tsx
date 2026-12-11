'use client';

import { useState, useTransition } from 'react';
import type { ActionResult } from '@/lib/api/action-result';
import { Alert } from '../ui/alert';
import { Button, type ButtonProps } from '../ui/button';

interface ActionButtonProps extends Omit<ButtonProps, 'onClick' | 'pending'> {
  action: () => Promise<ActionResult | void>;
  confirm?: string;
}

export function ActionButton({ action, confirm, children, ...props }: ActionButtonProps) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Button
        {...props}
        pending={pending}
        onClick={() => {
          if (confirm && !window.confirm(confirm)) return;
          setError(null);
          startTransition(async () => {
            const result = await action();
            if (result && !result.ok) setError(result.error);
          });
        }}
      >
        {children}
      </Button>
      {error && <Alert tone="error">{error}</Alert>}
    </span>
  );
}
