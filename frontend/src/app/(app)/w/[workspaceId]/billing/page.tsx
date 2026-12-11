import type { Metadata } from 'next';
import { Suspense } from 'react';
import { CancelSubscription } from '@/components/billing/cancel-subscription';
import { ActionForm } from '@/components/shell/action-form';
import { formatBytes, formatDate, formatDateTime, formatMoney } from '@/components/ui/format';
import { EmptyState, SkeletonList } from '@/components/ui/states';
import { SubmitButton } from '@/components/ui/submit-button';
import { getBilling, getWorkspace } from '@/lib/data/loaders';
import { cancelSubscription, startCheckout } from '../../../actions';

export const metadata: Metadata = { title: 'Plan & billing' };

interface Props {
  params: Promise<{ workspaceId: string }>;
}

async function Billing({ params }: Props) {
  const { workspaceId } = await params;
  const [workspace, billing] = await Promise.all([getWorkspace(workspaceId), getBilling(workspaceId)]);
  const isAdmin = workspace.role === 'OWNER' || workspace.role === 'ADMIN';

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-2 rounded-lg border border-zinc-200 p-5">
        <p className="text-sm text-zinc-500">Current plan</p>
        <p className="text-2xl font-semibold">{billing.plan}</p>
        {billing.currentPeriodEnd && <p className="text-sm text-zinc-600">Renews {formatDate(billing.currentPeriodEnd)}</p>}
        <p className="text-sm text-zinc-600">
          {billing.usage.members + billing.usage.pendingInvitations}/{billing.limits.maxMembers} members · {billing.usage.documents}/
          {billing.limits.maxDocuments} pages · {formatBytes(billing.usage.storageBytes)}/{formatBytes(billing.limits.maxStorageBytes)}
        </p>
        {isAdmin && billing.plan !== 'FREE' && <CancelSubscription action={cancelSubscription.bind(null, workspaceId)} />}
      </section>

      <section className="grid gap-4 sm:grid-cols-3" aria-label="Plans">
        {billing.plans.map((offer) => (
          <div key={offer.plan} className={`flex flex-col gap-3 rounded-lg border p-5 ${offer.plan === billing.plan ? 'border-zinc-900' : 'border-zinc-200'}`}>
            <div>
              <p className="font-semibold">{offer.plan}</p>
              <p className="text-sm text-zinc-600">{offer.amountCents === 0 ? 'Free' : `${formatMoney(offer.amountCents, offer.currency)} / month`}</p>
            </div>
            <ul className="flex flex-col gap-1 text-sm text-zinc-600">
              <li>{offer.limits.maxMembers} members</li>
              <li>{offer.limits.maxDocuments.toLocaleString('en-US')} pages</li>
              <li>{formatBytes(offer.limits.maxStorageBytes)} storage</li>
            </ul>
            {offer.plan === billing.plan ? (
              <span className="mt-auto text-sm font-medium">Current plan</span>
            ) : isAdmin && offer.plan !== 'FREE' ? (
              <ActionForm action={startCheckout.bind(null, workspaceId)} className="mt-auto">
                <input type="hidden" name="plan" value={offer.plan} />
                <SubmitButton className="w-full">Upgrade</SubmitButton>
              </ActionForm>
            ) : null}
          </div>
        ))}
      </section>

      {isAdmin && (
        <section className="flex flex-col gap-3" aria-labelledby="payments-heading">
          <h2 id="payments-heading" className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
            Payments
          </h2>
          {billing.payments.length === 0 ? (
            <EmptyState title="No payments yet" />
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-zinc-500">
                <tr>
                  <th className="py-2 font-medium">Date</th>
                  <th className="py-2 font-medium">Plan</th>
                  <th className="py-2 font-medium">Amount</th>
                  <th className="py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {billing.payments.map((payment) => (
                  <tr key={payment.id}>
                    <td className="py-2">{payment.paidAt ? formatDateTime(payment.paidAt) : '—'}</td>
                    <td className="py-2">{payment.plan}</td>
                    <td className="py-2">{formatMoney(payment.amountCents, payment.currency)}</td>
                    <td className="py-2">{payment.status.toLowerCase()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </div>
  );
}

export default function BillingPage(props: Props) {
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-6 py-10">
      <h1 className="text-2xl font-semibold">Plan & billing</h1>
      <Suspense fallback={<SkeletonList rows={4} label="Loading billing" />}>
        <Billing {...props} />
      </Suspense>
    </main>
  );
}
