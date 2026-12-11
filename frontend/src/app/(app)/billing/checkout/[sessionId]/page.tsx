import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { CheckoutActions } from '@/components/billing/checkout-actions';
import { formatDateTime, formatMoney } from '@/components/ui/format';
import { SkeletonList } from '@/components/ui/states';
import { isApiError } from '@/lib/api/errors';
import { getCheckoutSession } from '@/lib/data/loaders';
import { payCheckout, redeliverEvent } from '../../../actions';

export const metadata: Metadata = { title: 'Checkout' };

interface Props {
  params: Promise<{ sessionId: string }>;
}

async function Checkout({ params }: Props) {
  const { sessionId } = await params;
  let session;
  try {
    session = await getCheckoutSession(sessionId);
  } catch (error) {
    if (isApiError(error, 'NOT_FOUND') || isApiError(error, 'FORBIDDEN')) notFound();
    throw error;
  }
  return (
    <div className="flex flex-col gap-6">
      <dl className="grid grid-cols-2 gap-y-2 text-sm">
        <dt className="text-zinc-500">Workspace</dt>
        <dd>{session.workspaceName}</dd>
        <dt className="text-zinc-500">Plan</dt>
        <dd>{session.plan}</dd>
        <dt className="text-zinc-500">Total</dt>
        <dd className="font-semibold">{formatMoney(session.amountCents, session.currency)}</dd>
        <dt className="text-zinc-500">Expires</dt>
        <dd>{formatDateTime(session.expiresAt)}</dd>
      </dl>
      <CheckoutActions
        status={session.status}
        workspaceId={session.workspaceId}
        pay={payCheckout.bind(null, session.id)}
        redeliver={redeliverEvent}
        showRedeliver={process.env.APP_ENV !== 'production'}
      />
    </div>
  );
}

export default function CheckoutPage(props: Props) {
  return (
    <main className="flex flex-1 items-center justify-center bg-zinc-50 px-6 py-12">
      <div className="w-full max-w-md rounded-xl border border-zinc-200 bg-white p-8 shadow-sm">
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-indigo-600">Mock payment provider</p>
        <h1 className="mb-6 text-xl font-semibold">Complete your upgrade</h1>
        <Suspense fallback={<SkeletonList rows={4} label="Loading checkout" />}>
          <Checkout {...props} />
        </Suspense>
      </div>
    </main>
  );
}
