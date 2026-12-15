import { DocumentAccessLevel } from '../../../generated/prisma/enums.js';

interface JobBase {
  correlationId?: string;
}

export interface WorkspaceInvitationJob extends JobBase {
  invitationId: string;
  email: string;
  workspaceId: string;
  workspaceName: string;
  inviterId: string;
  acceptUrl: string;
}

export interface MentionJob extends JobBase {
  commentId: string;
  documentId: string;
  workspaceId: string;
  actorId: string;
  userIds: string[];
  excerpt: string;
}

export interface CommentReplyJob extends JobBase {
  commentId: string;
  threadId: string;
  documentId: string;
  workspaceId: string;
  actorId: string;
  excerpt: string;
}

export interface DocumentSharedJob extends JobBase {
  documentId: string;
  workspaceId: string;
  userId: string;
  actorId: string;
  level: DocumentAccessLevel;
  /**
   * When the share got this level (`document_shares.updated_at`, epoch ms): one notification per grant, so sharing
   * again after an unshare notifies again. Missing on jobs enqueued before this field existed.
   */
  sharedAt?: number;
}
