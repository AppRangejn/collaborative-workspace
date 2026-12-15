import 'server-only';
import { cache } from 'react';
import { api, apiPath } from '../api/server';
import type {
  BillingOverview,
  CheckoutSession,
  DocumentDetails,
  Invitation,
  Member,
  Notification,
  SearchResult,
  SharedDocument,
  TreeNode,
  UnreadCount,
  User,
  UserRef,
  Workspace,
} from '../api/contracts';

export const getCurrentUser = cache(() => api.get<User>('/auth/me'));
export const getWorkspaces = cache(() => api.get<Workspace[]>('/workspaces'));
export const getWorkspace = cache((workspaceId: string) => api.get<Workspace>(apiPath`/workspaces/${workspaceId}`));
export const getTree = cache((workspaceId: string) => api.get<TreeNode[]>(apiPath`/workspaces/${workspaceId}/documents/tree`));
export const getTrash = cache((workspaceId: string) => api.get<TreeNode[]>(apiPath`/workspaces/${workspaceId}/documents/trash`));
export const getMembers = cache((workspaceId: string) => api.get<Member[]>(apiPath`/workspaces/${workspaceId}/members`));
export const getWorkspaceInvitations = cache((workspaceId: string) => api.get<Invitation[]>(apiPath`/workspaces/${workspaceId}/invitations`));
export const getMyInvitations = cache(() => api.get<Invitation[]>('/invitations'));
export const getSharedWithMe = cache(() => api.get<SharedDocument[]>('/documents/shared-with-me'));
export const getBilling = cache((workspaceId: string) => api.get<BillingOverview>(apiPath`/workspaces/${workspaceId}/billing`));
export const getCheckoutSession = cache((sessionId: string) => api.get<CheckoutSession>(apiPath`/billing/checkout-sessions/${sessionId}`));
export const getUnreadCount = cache(() => api.get<UnreadCount>('/notifications/unread-count'));
export const getNotifications = cache(() => api.get<Notification[]>('/notifications', { query: { limit: 50 } }));
export const getDocument = cache((documentId: string, shareToken?: string) =>
  api.get<DocumentDetails>(apiPath`/documents/${documentId}`, { shareToken }),
);
export const getMentionCandidates = cache((documentId: string, shareToken?: string) =>
  api.get<UserRef[]>(apiPath`/documents/${documentId}/mention-candidates`, { shareToken }),
);
export const searchWorkspace = cache((workspaceId: string, q: string) =>
  api.get<SearchResult[]>(apiPath`/workspaces/${workspaceId}/search`, { query: { q, limit: 30 } }),
);
