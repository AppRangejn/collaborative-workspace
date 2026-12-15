export type WorkspaceRole = 'OWNER' | 'ADMIN' | 'EDITOR' | 'VIEWER';
export type AssignableRole = Exclude<WorkspaceRole, 'OWNER'>;
export type PlanCode = 'FREE' | 'PRO' | 'TEAM';
export type PaidPlan = Exclude<PlanCode, 'FREE'>;
export type AccessLevel = 'VIEW' | 'COMMENT' | 'EDIT';
export type LinkLevel = 'VIEW' | 'EDIT';
export type SnapshotReason = 'AUTO' | 'MANUAL' | 'BEFORE_RESTORE';
export type SubscriptionStatus = 'ACTIVE' | 'PAST_DUE' | 'CANCELED';
export type CheckoutSessionStatus = 'OPEN' | 'COMPLETED' | 'EXPIRED';
export type PaymentStatus = 'SUCCEEDED' | 'FAILED' | 'REFUNDED';
export type NotificationType = 'MENTION' | 'COMMENT_REPLY' | 'DOCUMENT_SHARED' | 'WORKSPACE_INVITATION';
export type AttachmentMimeType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

export interface User {
  id: string;
  email: string;
  name: string;
  avatarUrl?: string | null;
}

export interface UserRef {
  id: string;
  name: string;
}

export interface AuthTokens {
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: string;
  user: User;
}

export interface Workspace {
  id: string;
  name: string;
  role: WorkspaceRole;
  plan: PlanCode;
  createdAt: string;
}

export interface Member {
  user: User;
  role: WorkspaceRole;
  joinedAt: string;
}

export interface Invitation {
  id: string;
  email: string;
  role: WorkspaceRole;
  workspace: { id: string; name: string };
  invitedByName?: string | null;
  expiresAt: string;
  createdAt: string;
}

/** The most workspace members get from their role on a page and its subpages (OWNER/ADMIN are never capped). */
export type PageMemberAccess = 'NONE' | 'VIEW' | 'COMMENT';

export interface TreeNode {
  id: string;
  parentId: string | null;
  title: string;
  icon: string | null;
  position: number;
  isPublished: boolean;
  /** Restriction set on this page itself. */
  memberAccess?: PageMemberAccess | null;
  updatedAt: string;
}

export interface SharedDocument extends TreeNode {
  workspaceId: string;
  level: AccessLevel;
}

export interface DocumentPermissions {
  level: 'NONE' | AccessLevel;
  canView: boolean;
  canComment: boolean;
  canEdit: boolean;
  canManage: boolean;
  canRestrict: boolean;
}

export interface MemberAccess {
  /** Set on this page. */
  memberAccess: PageMemberAccess | null;
  /** What applies: the strictest restriction on this page or an ancestor. */
  inheritedMemberAccess: PageMemberAccess | null;
}

export interface PublicationInfo {
  slug: string;
  url: string;
  publishedAt: string;
}

export interface DocumentDetails {
  id: string;
  workspaceId: string;
  parentId: string | null;
  title: string;
  icon: string | null;
  contentVersion: number;
  permissions: DocumentPermissions;
  restriction: MemberAccess;
  publication: PublicationInfo | null;
  lastEditedBy: UserRef | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface Share {
  user: User;
  level: AccessLevel;
  createdAt: string;
}

export interface ShareLink {
  id: string;
  level: LinkLevel;
  expiresAt: string | null;
  createdAt: string;
}

export interface CreatedShareLink extends ShareLink {
  token: string;
  url: string;
}

export interface ResolvedShareLink {
  documentId: string;
  workspaceId: string;
  level: LinkLevel;
}

export type InlineMark = 'bold' | 'italic' | 'strike' | 'underline' | 'code';

export interface TextRun {
  text: string;
  marks?: InlineMark[];
  href?: string;
}

export interface ListItem {
  depth: number;
  content: TextRun[];
}

export interface TaskItem extends ListItem {
  checked: boolean;
}

export type Block =
  | { id: string; type: 'paragraph'; content: TextRun[] }
  | { id: string; type: 'heading'; level: 1 | 2 | 3; content: TextRun[] }
  | { id: string; type: 'bulletList'; items: ListItem[] }
  | { id: string; type: 'taskList'; items: TaskItem[] }
  | { id: string; type: 'codeBlock'; language: string | null; code: string }
  | { id: string; type: 'image'; attachmentId: string; alt: string };

export interface PublicPage {
  slug: string;
  title: string;
  description: string;
  blocks: Block[];
  contentVersion: number;
  publishedAt: string;
  updatedAt: string;
}

export interface Attachment {
  id: string;
  documentId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  status: 'PENDING' | 'UPLOADED';
}

export interface AttachmentUpload {
  attachment: Attachment;
  uploadUrl: string;
  uploadHeaders: Record<string, string>;
}

export interface AttachmentUrl {
  url: string;
  expiresAt: string;
}

export interface Version {
  id: string;
  title: string;
  reason: SnapshotReason;
  contentVersion: number;
  createdBy: UserRef | null;
  createdAt: string;
}

export interface VersionContent extends Version {
  blocks: Block[];
}

export interface Comment {
  id: string;
  threadId: string;
  author: UserRef | null;
  body: string;
  mentions: UserRef[];
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
}

export interface Thread {
  id: string;
  documentId: string;
  blockId: string;
  resolvedAt: string | null;
  resolvedBy: UserRef | null;
  comments: Comment[];
  createdAt: string;
}

export interface SearchResult {
  id: string;
  title: string;
  parentId: string | null;
  rank: number;
  snippet: Array<{ text: string; highlight: boolean }>;
}

export interface PlanLimits {
  maxMembers: number;
  maxDocuments: number;
  maxStorageBytes: number;
}

export interface Usage {
  members: number;
  pendingInvitations: number;
  documents: number;
  storageBytes: number;
}

export interface PlanOffer {
  plan: PlanCode;
  amountCents: number;
  currency: string;
  limits: PlanLimits;
}

export interface Payment {
  id: string;
  plan: PlanCode;
  amountCents: number;
  currency: string;
  status: PaymentStatus;
  paidAt: string | null;
}

export interface BillingOverview {
  plan: PlanCode;
  status: SubscriptionStatus;
  currentPeriodEnd: string | null;
  limits: PlanLimits;
  usage: Usage;
  plans: PlanOffer[];
  payments: Payment[];
}

export interface CheckoutSession {
  id: string;
  workspaceId: string;
  workspaceName: string;
  plan: PlanCode;
  amountCents: number;
  currency: string;
  status: CheckoutSessionStatus;
  expiresAt: string;
  checkoutUrl: string;
}

export interface ProviderDelivery {
  eventId: string;
  delivered: boolean;
  status: number;
}

interface NotificationBase {
  id: string;
  workspaceId: string | null;
  documentId: string | null;
  actor: UserRef | null;
  readAt: string | null;
  createdAt: string;
}

export type Notification =
  | (NotificationBase & { type: 'MENTION'; payload: { commentId: string; documentTitle: string; excerpt: string } })
  | (NotificationBase & {
      type: 'COMMENT_REPLY';
      payload: { commentId: string; threadId: string; documentTitle: string; excerpt: string };
    })
  | (NotificationBase & { type: 'DOCUMENT_SHARED'; payload: { documentTitle: string; level: AccessLevel } })
  | (NotificationBase & { type: 'WORKSPACE_INVITATION'; payload: { invitationId: string; workspaceName: string } });

export interface UnreadCount {
  count: number;
}

export interface ApiErrorBody {
  statusCode: number;
  code: string;
  message: string | string[];
  details?: Record<string, unknown>;
  correlationId?: string;
}
