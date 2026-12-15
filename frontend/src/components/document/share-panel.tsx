'use client';

import { useState } from 'react';
import type { WebsocketProvider } from 'y-websocket';
import { browserApi } from '@/lib/api/browser';
import type {
  AccessLevel,
  CreatedShareLink,
  LinkLevel,
  MemberAccess,
  PageMemberAccess,
  PublicationInfo,
  Share,
  ShareLink,
} from '@/lib/api/contracts';
import { errorMessage } from '@/lib/api/errors';
import { waitForSync } from '../editor/use-collab-session';
import { useResource } from '../hooks/use-resource';
import { Alert } from '../ui/alert';
import { Button } from '../ui/button';
import { Input, Select } from '../ui/field';
import { formatDateTime } from '../ui/format';
import { SkeletonList } from '../ui/states';
import { Panel } from './panel';

interface SharePanelProps {
  documentId: string;
  publication: PublicationInfo | null;
  provider: WebsocketProvider;
  hasUnsyncedChanges: boolean;
  /** Present for workspace OWNER/ADMIN, the only roles that may restrict a page. */
  restriction?: MemberAccess;
  onPublicationChange: (publication: PublicationInfo | null) => void;
  onRestrictionChange?: (restriction: MemberAccess) => void;
  onClose: () => void;
}

const MEMBER_ACCESS_OPTIONS: { value: PageMemberAccess | 'ROLE'; label: string }[] = [
  { value: 'ROLE', label: 'Workspace members: access by their role' },
  { value: 'COMMENT', label: 'Workspace members: can comment at most' },
  { value: 'VIEW', label: 'Workspace members: can view at most' },
  { value: 'NONE', label: 'Private: only owners, admins and people invited below' },
];

const MEMBER_ACCESS_LABELS: Record<PageMemberAccess, string> = {
  COMMENT: 'can comment at most',
  VIEW: 'can view at most',
  NONE: 'no access (private)',
};

const LEVEL_LABELS: Record<AccessLevel, string> = { VIEW: 'Can view', COMMENT: 'Can comment', EDIT: 'Can edit' };

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-b border-zinc-100 pb-5">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">{title}</h3>
      {children}
    </section>
  );
}

function CopyField({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex gap-2">
      <Input value={value} readOnly aria-label={label} onFocus={(event) => event.currentTarget.select()} />
      <Button
        variant="secondary"
        size="md"
        type="button"
        onClick={() =>
          void navigator.clipboard.writeText(value).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          })
        }
      >
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  );
}

const LINK_LIFETIMES = [
  { value: 'never', label: 'No expiry', days: null },
  { value: '1d', label: 'Expires in 1 day', days: 1 },
  { value: '7d', label: 'Expires in 7 days', days: 7 },
  { value: '30d', label: 'Expires in 30 days', days: 30 },
] as const;

type LinkLifetime = (typeof LINK_LIFETIMES)[number]['value'];

function linkExpiry(lifetime: LinkLifetime): string | undefined {
  const days = LINK_LIFETIMES.find((option) => option.value === lifetime)?.days;
  return days ? new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString() : undefined;
}

export function SharePanel({
  documentId,
  publication,
  provider,
  hasUnsyncedChanges,
  restriction,
  onPublicationChange,
  onRestrictionChange,
  onClose,
}: SharePanelProps) {
  const shares = useResource((signal) => browserApi.get<Share[]>(`/documents/${documentId}/shares`, { signal }), [documentId]);
  const links = useResource((signal) => browserApi.get<ShareLink[]>(`/documents/${documentId}/share-links`, { signal }), [documentId]);
  const [email, setEmail] = useState('');
  const [level, setLevel] = useState<AccessLevel>('VIEW');
  const [linkLevel, setLinkLevel] = useState<LinkLevel>('VIEW');
  const [linkLifetime, setLinkLifetime] = useState<LinkLifetime>('never');
  const [createdLink, setCreatedLink] = useState<CreatedShareLink | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'error' | 'success' | 'warning'; text: string } | null>(null);
  // Kept locally so the select shows the saved value right away, before the page data is refreshed.
  const [memberAccess, setMemberAccess] = useState<MemberAccess | undefined>(restriction);

  const run = async (key: string, operation: () => Promise<void>) => {
    setBusy(key);
    setMessage(null);
    try {
      await operation();
    } catch (error) {
      setMessage({ tone: 'error', text: errorMessage(error) });
    } finally {
      setBusy(null);
    }
  };

  const publish = () =>
    run('publish', async () => {
      const synced = await waitForSync(provider);
      if (!synced) {
        setMessage({
          tone: 'warning',
          text: 'Your latest changes have not reached the server yet. Reconnect and try again so the published page includes them.',
        });
        return;
      }
      const info = await browserApi.post<PublicationInfo>(`/documents/${documentId}/publication`);
      onPublicationChange(info);
      setMessage({ tone: 'success', text: 'Published. The public page updates automatically when you edit.' });
    });

  return (
    <Panel title="Share" onClose={onClose}>
      <div className="flex flex-col gap-5">
        {message && <Alert tone={message.tone}>{message.text}</Alert>}

        <Section title="Publish to the web">
          {publication ? (
            <>
              <CopyField value={publication.url} label="Public page URL" />
              <p className="text-xs text-zinc-500">Published {formatDateTime(publication.publishedAt)}</p>
              <div className="flex gap-2">
                <a href={`/p/${publication.slug}`} target="_blank" rel="noreferrer" className="text-sm font-medium underline underline-offset-4">
                  Open public page
                </a>
                <Button
                  variant="danger"
                  size="sm"
                  className="ml-auto"
                  pending={busy === 'unpublish'}
                  onClick={() =>
                    void run('unpublish', async () => {
                      await browserApi.delete(`/documents/${documentId}/publication`);
                      onPublicationChange(null);
                      setMessage({ tone: 'success', text: 'The page is no longer public.' });
                    })
                  }
                >
                  Unpublish
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-sm text-zinc-600">Anyone with the link can read a published page. It is served as a static page and refreshed after edits.</p>
              {hasUnsyncedChanges && <Alert tone="warning">Some changes are still syncing. Publishing waits for them.</Alert>}
              <Button pending={busy === 'publish'} onClick={() => void publish()}>
                Publish
              </Button>
            </>
          )}
        </Section>

        {memberAccess && (
          <Section title="Workspace access">
            <Select
              value={memberAccess.memberAccess ?? 'ROLE'}
              aria-label="Workspace member access"
              disabled={busy === 'member-access'}
              onChange={(event) => {
                const value = event.target.value as PageMemberAccess | 'ROLE';
                void run('member-access', async () => {
                  const updated = await browserApi.put<MemberAccess>(`/documents/${documentId}/member-access`, {
                    memberAccess: value === 'ROLE' ? null : value,
                  });
                  setMemberAccess(updated);
                  onRestrictionChange?.(updated);
                  setMessage({ tone: 'success', text: 'Workspace access updated for this page and its subpages.' });
                });
              }}
            >
              {MEMBER_ACCESS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
            {memberAccess.inheritedMemberAccess && memberAccess.inheritedMemberAccess !== memberAccess.memberAccess && (
              <p className="text-xs text-zinc-500" data-testid="inherited-restriction">
                A parent page limits members to: {MEMBER_ACCESS_LABELS[memberAccess.inheritedMemberAccess]}. Subpages can only be more
                restricted.
              </p>
            )}
            <p className="text-xs text-zinc-500">
              Applies to subpages too. Owners and admins always keep full access; people invited below keep their level.
            </p>
          </Section>
        )}

        <Section title="Invite people to this page">
          <form
            className="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void run('share', async () => {
                await browserApi.put(`/documents/${documentId}/shares`, { email: email.trim(), level });
                setEmail('');
                shares.reload();
              });
            }}
          >
            <Input type="email" required placeholder="name@company.com" value={email} onChange={(event) => setEmail(event.target.value)} aria-label="Email" />
            <div className="flex gap-2">
              <Select value={level} onChange={(event) => setLevel(event.target.value as AccessLevel)} aria-label="Access level">
                {(Object.keys(LEVEL_LABELS) as AccessLevel[]).map((value) => (
                  <option key={value} value={value}>
                    {LEVEL_LABELS[value]}
                  </option>
                ))}
              </Select>
              <Button type="submit" pending={busy === 'share'}>
                Share
              </Button>
            </div>
          </form>
          {shares.status === 'loading' && !shares.data && <SkeletonList rows={2} />}
          {shares.status === 'error' && <Alert tone="error">{shares.error}</Alert>}
          <ul className="flex flex-col gap-2">
            {shares.data?.map((share) => (
              <li key={share.user.id} className="flex items-center gap-2 text-sm">
                <span className="flex-1 truncate">
                  {share.user.name} <span className="text-zinc-500">{share.user.email}</span>
                </span>
                <span className="text-xs text-zinc-500">{LEVEL_LABELS[share.level]}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove ${share.user.name}`}
                  onClick={() =>
                    void run(`remove-${share.user.id}`, async () => {
                      await browserApi.delete(`/documents/${documentId}/shares/${share.user.id}`);
                      shares.reload();
                    })
                  }
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        </Section>

        <Section title="Share links">
          <div className="flex gap-2">
            <Select value={linkLevel} onChange={(event) => setLinkLevel(event.target.value as LinkLevel)} aria-label="Link access level">
              <option value="VIEW">Anyone signed in with the link can view</option>
              <option value="EDIT">Anyone signed in with the link can edit</option>
            </Select>
            <Select value={linkLifetime} onChange={(event) => setLinkLifetime(event.target.value as LinkLifetime)} aria-label="Link expiration" className="w-36">
              {LINK_LIFETIMES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
            <Button
              pending={busy === 'link'}
              onClick={() =>
                void run('link', async () => {
                  setCreatedLink(await browserApi.post<CreatedShareLink>(`/documents/${documentId}/share-links`, {
                      level: linkLevel,
                      expiresAt: linkExpiry(linkLifetime),
                    }));
                  links.reload();
                })
              }
            >
              Create
            </Button>
          </div>
          {createdLink && (
            <div className="flex flex-col gap-1">
              <CopyField value={createdLink.url} label="New share link" />
              <p className="text-xs text-zinc-500">Copy it now: the link is shown only once.</p>
            </div>
          )}
          <ul className="flex flex-col gap-2">
            {links.data?.map((link) => (
              <li key={link.id} className="flex items-center gap-2 text-sm">
                <span className="flex-1">
                  {link.level === 'EDIT' ? 'Edit link' : 'View link'}
                  <span className="block text-xs text-zinc-500">
                    Created {formatDateTime(link.createdAt)} · {link.expiresAt ? `expires ${formatDateTime(link.expiresAt)}` : 'never expires'}
                  </span>
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    void run(`revoke-${link.id}`, async () => {
                      await browserApi.delete(`/documents/${documentId}/share-links/${link.id}`);
                      links.reload();
                    })
                  }
                >
                  Revoke
                </Button>
              </li>
            ))}
          </ul>
        </Section>
      </div>
    </Panel>
  );
}
