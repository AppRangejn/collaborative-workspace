'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useActionState, useEffect } from 'react';
import type { ActionResult } from '@/lib/api/action-result';
import type { CheckoutSessionStatus, ProviderDelivery } from '@/lib/api/contracts';
import { Alert } from '../ui/alert';
import { Spinner } from '../ui/states';
import { SubmitButton } from '../ui/submit-button';

type DeliveryAction = (previous: ActionResult<ProviderDelivery> | null) => Promise<ActionResult<ProviderDelivery>>;

interface CheckoutActionsProps {
  status: CheckoutSessionStatus;
  workspaceId: string;
  pay: DeliveryAction;
  redeliver: (eventId: string, previous: ActionResult<ProviderDelivery> | null) => Promise<ActionResult<ProviderDelivery>>;
  showRedeliver: boolean;
}

function Redeliver({ eventId, redeliver }: { eventId: string; redeliver: CheckoutActionsProps['redeliver'] }) {
  const [state, action] = useActionState(redeliver.bind(null, eventId), null);
  return (
    <form action={action} className="flex flex-col gap-2 rounded-md border border-dashed border-zinc-300 p-3">
      <p className="text-xs text-zinc-600">
        Developer tool: send the same signed webhook event <code>{eventId}</code> again to verify idempotent processing.
      </p>
      <SubmitButton size="sm" variant="secondary" className="self-start">
        Re-deliver webhook
      </SubmitButton>
      {state && <Alert tone={state.ok ? 'success' : 'error'}>{state.ok ? state.message : state.error}</Alert>}
    </form>
  );
}

export function CheckoutActions({ status, workspaceId, pay, redeliver, showRedeliver }: CheckoutActionsProps) {
  const router = useRouter();
  const [state, payAction] = useActionState(pay, null);
  const waiting = state?.ok === true && status === 'OPEN';

  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => router.refresh(), 1000);
    const stop = window.setTimeout(() => window.clearInterval(timer), 20_000);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(stop);
    };
  }, [waiting, router]);

  return (
    <div className="flex flex-col gap-4">
      {status === 'OPEN' && !waiting && (
        <form action={payAction}>
          <SubmitButton className="w-full">Pay now</SubmitButton>
        </form>
      )}
      {state && !state.ok && <Alert tone="error">{state.error}</Alert>}
      {waiting && <Spinner label="Payment accepted. Waiting for the provider webhook…" />}
      {status === 'COMPLETED' && (
        <Alert tone="success">
          Payment confirmed by webhook. <Link href={`/w/${workspaceId}/billing`} className="font-medium underline">Back to billing</Link>
        </Alert>
      )}
      {status === 'EXPIRED' && <Alert tone="warning">This checkout session has expired. Start a new one from the billing page.</Alert>}
      {showRedeliver && state?.ok && <Redeliver eventId={state.data.eventId} redeliver={redeliver} />}
    </div>
  );
}
