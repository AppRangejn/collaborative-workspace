'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { runAction, type ActionResult } from '@/lib/api/action-result';
import { api, apiPath } from '@/lib/api/server';
import type {
  AssignableRole,
  CheckoutSession,
  DocumentDetails,
  Invitation,
  PaidPlan,
  ProviderDelivery,
  ResolvedShareLink,
  Workspace,
} from '@/lib/api/contracts';

const text = (formData: FormData, name: string): string => {
  const value = formData.get(name);
  return typeof value === 'string' ? value.trim() : '';
};

const ROLES: readonly AssignableRole[] = ['ADMIN', 'EDITOR', 'VIEWER'];
const PLANS: readonly PaidPlan[] = ['PRO', 'TEAM'];

function role(formData: FormData): AssignableRole {
  const value = text(formData, 'role');
  return (ROLES as readonly string[]).includes(value) ? (value as AssignableRole) : 'VIEWER';
}

export async function createWorkspace(_previous: ActionResult<Workspace> | null, formData: FormData): Promise<ActionResult<Workspace>> {
  const result = await runAction(() => api.post<Workspace>('/workspaces', { name: text(formData, 'name') }));
  if (result.ok) redirect(`/w/${result.data.id}`);
  return result;
}

export async function renameWorkspace(workspaceId: string, _previous: ActionResult<Workspace> | null, formData: FormData): Promise<ActionResult<Workspace>> {
  const result = await runAction(() => api.patch<Workspace>(apiPath`/workspaces/${workspaceId}`, { name: text(formData, 'name') }), 'Workspace renamed.');
  if (result.ok) refresh();
  return result;
}

export async function deleteWorkspace(workspaceId: string, _previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const workspace = await api.get<Workspace>(apiPath`/workspaces/${workspaceId}`);
  if (text(formData, 'confirm') !== workspace.name) {
    return { ok: false, error: 'Type the workspace name exactly to confirm.', code: 'VALIDATION_FAILED' };
  }
  const result = await runAction(() => api.delete<undefined>(apiPath`/workspaces/${workspaceId}`));
  if (result.ok) redirect('/workspaces');
  return result;
}

export async function inviteMember(workspaceId: string, _previous: ActionResult<Invitation> | null, formData: FormData): Promise<ActionResult<Invitation>> {
  const email = text(formData, 'email');
  const result = await runAction(
    () => api.post<Invitation>(apiPath`/workspaces/${workspaceId}/invitations`, { email, role: role(formData) }),
    `Invitation sent to ${email}.`,
  );
  if (result.ok) refresh();
  return result;
}

export async function revokeInvitation(workspaceId: string, invitationId: string): Promise<ActionResult> {
  const result = await runAction(() => api.delete<undefined>(apiPath`/workspaces/${workspaceId}/invitations/${invitationId}`));
  if (result.ok) refresh();
  return result;
}

export async function changeMemberRole(workspaceId: string, userId: string, _previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const result = await runAction(() => api.patch<undefined>(apiPath`/workspaces/${workspaceId}/members/${userId}`, { role: role(formData) }), 'Role updated.');
  if (result.ok) refresh();
  return result;
}

export async function removeMember(workspaceId: string, userId: string): Promise<ActionResult> {
  const result = await runAction(() => api.delete<undefined>(apiPath`/workspaces/${workspaceId}/members/${userId}`));
  if (result.ok) refresh();
  return result;
}

export async function acceptInvitation(invitationId: string): Promise<ActionResult> {
  const result = await runAction(() => api.post<Workspace>(apiPath`/invitations/${invitationId}/accept`));
  if (result.ok) redirect(`/w/${result.data.id}`);
  return { ok: false, error: result.error, code: result.code };
}

export async function declineInvitation(invitationId: string): Promise<ActionResult> {
  const result = await runAction(() => api.post<undefined>(apiPath`/invitations/${invitationId}/decline`));
  if (result.ok) refresh();
  return result;
}

export async function acceptInvitationToken(token: string): Promise<ActionResult> {
  const result = await runAction(() => api.post<Workspace>('/invitations/accept', { token }));
  if (result.ok) redirect(`/w/${result.data.id}`);
  return { ok: false, error: result.error, code: result.code };
}

export async function openShareLink(token: string): Promise<ActionResult> {
  const result = await runAction(() => api.post<ResolvedShareLink>('/share-links/resolve', { token }));
  if (result.ok) redirect(`/d/${result.data.documentId}?share=${encodeURIComponent(token)}`);
  return { ok: false, error: result.error, code: result.code };
}

export async function restoreDocument(workspaceId: string, documentId: string): Promise<ActionResult> {
  const result = await runAction(() => api.post<DocumentDetails>(apiPath`/documents/${documentId}/restore`));
  if (result.ok) redirect(`/w/${workspaceId}/d/${documentId}`);
  return { ok: false, error: result.error, code: result.code };
}

export async function startCheckout(workspaceId: string, _previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const plan = text(formData, 'plan');
  if (!(PLANS as readonly string[]).includes(plan)) return { ok: false, error: 'Choose a paid plan.', code: 'VALIDATION_FAILED' };
  const result = await runAction(() => api.post<CheckoutSession>(apiPath`/workspaces/${workspaceId}/billing/checkout`, { plan }));
  if (result.ok) redirect(`/billing/checkout/${result.data.id}`);
  return { ok: false, error: result.error, code: result.code };
}

export async function payCheckout(sessionId: string, _previous: ActionResult<ProviderDelivery> | null): Promise<ActionResult<ProviderDelivery>> {
  const result = await runAction(() => api.post<ProviderDelivery>(apiPath`/billing/checkout-sessions/${sessionId}/pay`));
  if (result.ok) refresh();
  return result;
}

export async function cancelSubscription(workspaceId: string, _previous: ActionResult<ProviderDelivery> | null): Promise<ActionResult<ProviderDelivery>> {
  const result = await runAction(
    () => api.post<ProviderDelivery>(apiPath`/workspaces/${workspaceId}/billing/cancel`),
    'Cancellation sent. The plan switches to Free once the provider confirms it.',
  );
  if (result.ok) refresh();
  return result;
}

export async function redeliverEvent(eventId: string, _previous: ActionResult<ProviderDelivery> | null): Promise<ActionResult<ProviderDelivery>> {
  const result = await runAction(
    () => api.post<ProviderDelivery>(apiPath`/billing/mock-provider/events/${eventId}/redeliver`),
    'The same webhook event was delivered again. It is recognised as a duplicate and applied only once.',
  );
  if (result.ok) refresh();
  return result;
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  await api.post(apiPath`/notifications/${notificationId}/read`);
  refresh();
}

export async function markAllNotificationsRead(): Promise<void> {
  await api.post('/notifications/read-all');
  refresh();
}
