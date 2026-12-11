'use client';

import { useActionState } from 'react';
import type { ActionResult } from '@/lib/api/action-result';
import type { ProviderDelivery } from '@/lib/api/contracts';
import { Alert } from '../ui/alert';
import { SubmitButton } from '../ui/submit-button';

export function CancelSubscription({ action }: { action: (previous: ActionResult<ProviderDelivery> | null) => Promise<ActionResult<ProviderDelivery>> }) {
  const [state, formAction] = useActionState(action, null);
  return (
    <form
      action={formAction}
      onSubmit={(event) => {
        if (!window.confirm('Downgrade this workspace to the Free plan?')) event.preventDefault();
      }}
      className="flex flex-col gap-2"
    >
      <SubmitButton variant="secondary" size="sm" className="self-start">
        Cancel subscription
      </SubmitButton>
      {state && <Alert tone={state.ok ? 'success' : 'error'}>{state.ok ? state.message : state.error}</Alert>}
    </form>
  );
}
