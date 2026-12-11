import type { TestUser } from './users.js';

export interface WorkspaceBody {
  id: string;
  name: string;
}

export interface DocumentBody {
  id: string;
  workspaceId: string;
  title: string;
  contentVersion: number;
  permissions: { level: string; canView: boolean; canComment: boolean; canEdit: boolean; canManage: boolean };
}

export interface InvitationBody {
  id: string;
  email: string;
  role: string;
  workspace: { id: string; name: string };
}

export async function createWorkspace(owner: TestUser, name: string): Promise<WorkspaceBody> {
  const response = await owner.http.post<WorkspaceBody>('/workspaces', { name });
  if (response.status !== 201) throw new Error(`workspace: ${response.status} ${JSON.stringify(response.body)}`);
  return response.body;
}

export async function createDocument(owner: TestUser, workspaceId: string, title: string): Promise<DocumentBody> {
  const response = await owner.http.post<DocumentBody>(`/workspaces/${workspaceId}/documents`, { title });
  if (response.status !== 201) throw new Error(`document: ${response.status} ${JSON.stringify(response.body)}`);
  return response.body;
}

export async function addMember(owner: TestUser, workspaceId: string, member: TestUser, role: string): Promise<void> {
  const invite = await owner.http.post<InvitationBody>(`/workspaces/${workspaceId}/invitations`, {
    email: member.email,
    role,
  });
  if (invite.status !== 201) throw new Error(`invite: ${invite.status} ${JSON.stringify(invite.body)}`);
  const accepted = await member.http.post(`/invitations/${invite.body.id}/accept`);
  if (accepted.status !== 200) throw new Error(`accept: ${accepted.status} ${JSON.stringify(accepted.body)}`);
}
