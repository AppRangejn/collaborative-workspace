# Collab Docs

A small Notion: workspaces, nested pages, real-time collaborative editing on Yjs, comments and mentions, version
history, public pages rendered with SSR/ISR, full-text search and a mock subscription with plan limits.

## Quick start

```bash
cp .env.example .env
docker compose up --build
```

- app: http://localhost:3000
- API: http://localhost:4000/api/v1, Swagger: http://localhost:4000/api/docs
- collab WebSocket: ws://localhost:4001/collab
- health and metrics: http://localhost:4000/health, http://localhost:4000/metrics (no token in development; staging
  and production require `Authorization: Bearer $METRICS_TOKEN`)
- MinIO console: http://localhost:9001

Migrations are applied by the one-shot `migrate` service; the API creates the file bucket on start. If a port is
taken, change the matching `*_HOST_PORT` in `.env`. `api` and `collab` have a healthcheck on `/health` (database and
Redis, plus storage for the API), and `web` starts only once both are actually ready.

MinIO: official MinIO images and binaries are no longer distributed, so `infra/minio/Dockerfile` builds the server
from the official source (tag `RELEASE.2025-10-15T17-29-55Z`). The first build takes a few minutes, then it is cached.

Without Docker for the application itself:

```bash
docker compose up -d postgres redis minio
cd backend && npm install && npx prisma migrate dev
npm run start:dev            # API (also runs the queue workers unless QUEUE_WORKERS_ENABLED=false)
npm run start:collab:dev     # collab gateway
cd ../frontend && npm install && npm run dev
```

Node.js 22.15 or newer is required (built-in `zlib.zstdCompress` for version snapshots; Docker and CI use `node:22`).

### Configuration and secrets

Configuration is read from one `.env` file in the repository root per profile: `.env` for development, `.env.staging`
for staging (templates: `.env.example`, `.env.staging.example`), `.env.test` for tests. The backend refuses to start
when a variable is missing. Secrets live only in these files.

After pulling these changes, update your local `.env` / `.env.test` from `.env.example`:

| Variable | Used by | Purpose |
|---|---|---|
| `JWT_PRIVATE_KEY` | API only | Ed25519 private key (base64 PKCS#8 DER or PEM) that signs access tokens and collab tickets |
| `JWT_PUBLIC_KEY` | API, collab, worker, web | Matching public key (base64 SPKI DER or PEM); the only key the frontend gets |
| `INTERNAL_API_SECRET` | API, web | Server-to-server calls from Next.js (rate-limit bypass for public pages, slug existence checks) |
| `FRONTEND_REVALIDATE_SECRET` | worker, web | Only for `POST /api/revalidate` from the worker to Next.js |
| `TRUSTED_PROXY_HOPS` | web | Number of reverse proxies in front of Next.js that append to `X-Forwarded-For` (0 = exposed directly) |

`JWT_ACCESS_SECRET` no longer exists. Generate a key pair with `npm run keys:generate` in `backend/`. `.env.example`
contains a development key pair; staging and production refuse to start with it, with any value from the examples
(`dev-…`, `change-me`, `minioadmin`, `<…>` placeholders), with a private key that does not match the public key, or
when one secret is reused for two purposes (`INTERNAL_API_SECRET`, `FRONTEND_REVALIDATE_SECRET`,
`BILLING_WEBHOOK_SECRET`). Refresh tokens need no secret: they are random opaque values stored only as SHA-256
hashes.

Optional variables: `INTERNAL_BIND_ADDRESS` (host address for Postgres, Redis, the API and the MinIO console,
default `127.0.0.1`), `DATABASE_POOL_SIZE` (Postgres pool per process, default 10), `POSTGRES_SHARED_BUFFERS`,
`POSTGRES_EFFECTIVE_CACHE_SIZE`, `POSTGRES_WORK_MEM` (Postgres memory in compose, default 256MB, 1GB, 8MB),
`REDIS_CACHE_URL` (separate Redis for caches), `QUEUE_WORKERS_ENABLED` (run queue workers in this process, default
true). In Docker the application talks to Postgres through PgBouncer in transaction mode, while migrations connect
directly because `prisma migrate` holds a session advisory lock. Validation runs at application start, not when the
config is imported, so backend unit tests need no `.env`, as in CI.

## Layout

```
backend/            NestJS: REST API (port 4000), collab gateway (port 4001) and queue worker — one project, three entrypoints
frontend/           Next.js 16, App Router
infra/minio/        MinIO built from source
docker-compose.yml  postgres, pgbouncer, redis, redis-cache, minio, migrate, api, worker, collab, web
.github/workflows/  backend-ci.yml, frontend-ci.yml
docs/               tz.md (specification), review-todo.md (review checklist and accepted decisions)
```

Backend modules: `auth`, `workspaces`, `documents`, `collab-gateway`, `comments`, `search-sync`, `billing`,
`notifications`. Infrastructure (Prisma, Redis, BullMQ, S3, logger, metrics) lives in `infrastructure/`.

## Architecture

The collab gateway is a separate process because it holds open sockets and documents in memory; it can be restarted
and scaled independently of REST. The API and the gateway talk over Redis pub/sub: "flush your changes now", "someone's
access changed", "a document was deleted", "a version is being restored". Gateway instances use the same channel to
exchange edits, persistence confirmations and state vectors when a room opens.

BullMQ workers (document projection and compaction, search indexing, page revalidation, notifications, billing
webhooks, storage cleanup) run in a separate `worker` container from the same image as the API:
`dist/worker.main.js` starts the same modules without HTTP. With `QUEUE_WORKERS_ENABLED=false` the API only enqueues
jobs. Without the variable the workers start inside the API process, so a local run without Docker and the tests work
with one process; a separate worker is started with `npm run start:worker:dev`.

Edits that arrive at a gateway within 40 ms are merged with `Y.mergeUpdates` and sent to the other instances as one
Redis message; the same merged batch is the unit of persistence and of confirmation between instances, so the hashes
in `updates-persisted` match what the others received. Cursors and selections (awareness) are relayed to the other
participants of the room, never back to the author.

## Technology choices

- **Auth: JWT access + refresh rather than Auth.js.** The backend is a separate service, and the collab gateway has to
  authenticate users itself during the WebSocket handshake; JWT gives that without a shared session store. Access
  tokens live 15 minutes, refresh tokens 30 days and rotate on every use; reusing an old refresh token revokes its
  whole family. In the browser both are httpOnly cookies. Tokens are signed with **EdDSA (Ed25519)** by the API only;
  every other process, including the Next.js middleware, verifies them with the public key, so nothing outside the
  API can mint a token.
- **Search: Postgres full-text rather than Meilisearch.** Enough for thousands of pages per workspace, with no extra
  service; permissions are applied in the same request, so a hidden page cannot be found.
- **ORM: Prisma.** Typed client and migrations; raw SQL through `$queryRaw` where needed (`tsvector`, trigram
  operators, recursive queries over the page tree, advisory locks).
- **Editor: TipTap + Yjs.** Blocks: paragraph, headings H1–H3, bullet list, checklist, code, image. Undo/redo (buttons,
  `Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z`) uses the Yjs UndoManager: only your own edits are undone, other people's stay.

## Next.js: server and client

Everything that only displays data is a Server Component. A Client Component appears only where browser state is
needed: the socket, the editor, drag & drop.

- **Public page `/p/[slug]`** is purely server-rendered, without client JS for the content. Data is cached with
  `'use cache'` and a page tag (ISR). Meta tags (title, description, Open Graph) come from the content; the page reads
  fine with JavaScript disabled. An unknown slug returns a real **HTTP 404** (see below).
- **Workspace dashboard, workspace list, billing, search, trash** are Server Components with streaming: each
  independent data block has its own `<Suspense>` with a skeleton.
- **Editor, page tree, comments, versions, sharing** are Client Components. The editor keeps the WebSocket, shows
  presence and other people's carets, and has offline and "restoring version" indicators.
- **Server Actions** handle regular forms: sign-in and sign-up, creating a workspace, invitations, roles, payment.
  Document text never goes through Server Actions, only through the CRDT socket.
- **Edge middleware** (`src/middleware.ts`) separates public and private routes. It verifies the JWT on the edge with
  the public key (`jose`, Ed25519), sends unauthenticated users to `/login`, refreshes a token that is about to expire
  and sets a correlation id. Next 16 deprecates `middleware.ts` in favour of `proxy.ts`, but `proxy.ts` runs only on
  Node, and the edge runtime is what we need here.
- **BFF.** Client components call `/api/proxy/*`, which adds the token from the cookie, so the access token never
  reaches JS or the page HTML. A WebSocket cannot carry an httpOnly cookie to another port, so before each connection
  the client fetches a ticket from `/api/auth/collab-ticket?documentId=…`: Next calls `POST /auth/collab-ticket` on
  behalf of the user, and the API signs a JWT with `typ: collab`, the document id and the session end. The ticket
  lives 60 seconds, is good only for the handshake of its own document, and the REST guard and the middleware reject
  it because they expect `typ: access`. Tickets are single-use: each has its own `jti`, which the gateway records in
  the main Redis on the first handshake (`SET NX` for the remaining ticket lifetime plus 5 seconds of clock skew), so
  a replay gets 401 before any limit or database query. The key lives in the `noeviction` Redis, not in the cache,
  because an evicted key would allow a replay. An open socket lives until the end of the session: the gateway closes
  it with code 4001 when the access token the ticket was issued from expires, and the client reconnects with a new
  ticket. The proxy rejects paths with `.` and `..`, so URL normalisation cannot reach the forbidden `auth` and
  `billing` routes.
- **Types.** Server/client contracts are in `src/lib/api/contracts.ts`, without `any`.
- **Errors** are handled in one place: `lib/api/errors.ts` maps backend codes to readable messages, and the CRDT
  connection state lives in `editor/collab-status.ts`. Every key screen has loading, empty and error states.
- **React StrictMode.** `useCollabSession` creates the `Y.Doc` and the provider inside its effect (StrictMode runs
  effects twice) and returns `connection: null` until then; `DocumentView` renders the editor only with a live pair.

### HTTP 404 for unknown public pages

With Cache Components, the first request for an uncached slug streams the prerendered fallback shell, so the 200
status is already sent when the page calls `notFound()`. The middleware therefore asks the API first
(`HEAD /api/v1/public/pages/:slug` with `x-internal-secret`) and rewrites to `/_not-found` with status 404 when the page
does not exist. Existing pages are remembered in the middleware for 5 seconds (at most 1000 entries); missing ones are
never cached; if the API does not answer within 1.5 s the request is rendered normally.

### How a public page is updated

After an edit of a published page is projected, the backend enqueues a revalidation job with a 5-second delay. While
it waits, further edits do not create new jobs, so during continuous editing the page is revalidated at most every 5
seconds and lags the editor by at most that (plus the flush and projection debounce, about 4 s). The worker calls
`POST /api/revalidate` on the frontend with `FRONTEND_REVALIDATE_SECRET`, which calls `revalidateTag`; the next visitor
gets the fresh page. Editing is never slowed down because all of this runs in the background. Publish, unpublish,
deleting a page and deleting a workspace revalidate immediately.

The API also caches the public page in Redis, and that cache is versioned: the key contains a counter that is bumped
after every change and once more in the worker before `revalidateTag`. A slow request that read old content before
the edit writes it under a dead key. This does not protect a Next render that started before the write and finished
after the revalidation, so every immediate revalidation gets a follow-up one 5 seconds later that removes such a late
cache entry.

## Access control

Workspace roles: Owner and Admin manage everything, Editor edits, Viewer only reads. An Admin can invite and assign
only Editors and Viewers; only the Owner invites or appoints an Admin.

Per page:

- **Shares** give a specific person view, comment or edit access; **share links** give view or edit access, with or
  without an expiry.
- **Restrictions** (`documents.member_access`: `NONE`, `VIEW`, `COMMENT`) cap what workspace members get from their
  role, which makes a page private or read-only for the workspace. Only the Owner and Admins can set them
  (`PUT /documents/:id/member-access`, "Workspace access" in the share panel), and they are never restricted
  themselves.
- **Inheritance.** Along the chain of ancestors the strictest restriction wins, so a subpage is never more open to
  members than its parent. Shares and share links apply to the page and every page below it, and the highest level
  wins. A share therefore opens a private page (and its subpages) to the person it names.
- The effective level is the highest of: the capped role level, the inherited share and the link. An Editor capped
  below edit on a page cannot share, move or delete it there. Only the Owner and Admins can move a page to a place
  where its members' access becomes more open. The same holds for restoring a page from the trash while its parent
  stays deleted: the page moves to the root and keeps the restriction and the direct shares it inherited from its
  deleted ancestors (copied onto it), so restoring never opens it to more people.

`DocumentAccessService` is the single resolver used by every entry point. A single page is resolved with one recursive
query over its ancestors (REST, the WebSocket, mentions); a whole workspace in one pass over its tree (tree, trash,
search). The tree hides pages a member cannot view and attaches visible subpages to their nearest visible ancestor, so
titles of hidden pages never leak. `GET /documents/:id/mention-candidates` offers only people who can view the page,
and only to callers whose own access is a membership or a direct share: someone holding just a share link gets an
empty list, so the link does not reveal the workspace's members. Search skips resolving the whole tree when nothing
can be hidden from the user (Owner/Admin, or a workspace without restricted pages, checked with a partial index).

Pages can be nested at most 64 levels deep (`MAX_PAGE_DEPTH`): creating or moving a page past that answers 422
`PAGE_TOO_DEEP`, counting the whole subtree that moves along. The recursive queries above stop at 256 levels to
survive a corrupted tree; the depth limit keeps every real tree well inside that bound, so the ancestor walk always
reaches the root and a restriction set high up is never cut off.

With no access at all the API answers 404, so it does not even confirm the document exists; with insufficient access
(a Viewer trying to edit) the answer is 403. The collab gateway uses the same logic and simply ignores updates from
read-only connections, even if they are sent to the socket by hand. When access changes during a session (role,
share, link, restriction, or moving the page under another parent), the gateway re-checks the open sockets of the
whole affected subtree and reconnects people with their new rights. For a link with an expiry the gateway sets a timer
on `expiresAt`: when it fires the socket is closed with 4403, and reconnecting is refused.

## Consistency

Strong consistency where a mistake costs money or security:

- **permissions**: plain Postgres transactions; new rights apply immediately, including in open sockets;
- **plan limits**: check and create in one transaction with `SELECT … FOR UPDATE`, so two parallel requests cannot
  exceed a limit. Restoring from the trash brings back only the pages deleted together with the root and counts
  exactly those against the limit. Unfinished uploads reserve space until they expire. Files of trashed pages still
  count against storage, because the page can be restored;
- **billing**: only the webhook handler changes the plan, in one transaction with the payment record.

Eventual consistency where a few seconds of delay harm nobody and synchronous work would slow down editing:

- **document projection** (title, text, blocks): a debounced job 2 seconds after the last flush (immediately after
  publish and restore). The editor itself never waits for it;
- **search index**: a job 10 seconds after the first projected change; edits in that window create no extra jobs and
  the job reads the newest text. The deduplication key is released half a second before the job starts, so an edit on
  the boundary creates a new job instead of being lost. Permissions are checked at search time, so a lagging index
  never shows anything it should not;
- **public pages (ISR)**: fresh a few seconds after an edit;
- **the document itself**: a CRDT, all copies converge to one state regardless of delivery order and duplicates.

## Database and indexes

Postgres, schema in `backend/prisma/schema.prisma`, migrations in `backend/prisma/migrations`. Indexes match the
permission checks and the most frequent queries:

- **permissions:** `workspace_members` has the primary key `(workspace_id, user_id)` and an index on `user_id`;
  `document_shares` has a unique `(document_id, user_id)` and an index on `user_id`; share links are looked up by
  token hash (unique) and by `document_id`;
- **tree and trash:** `documents (workspace_id, parent_id, position)` and `documents (workspace_id, deleted_at)`;
  ancestor chains walk the primary key;
- **search:** GIN on `search_vector`, trigram GIN (`gin_trgm_ops`) on `search_text`, and an index on `workspace_id` in
  `document_search_index`;
- **CRDT:** `document_updates` has a unique `(document_id, update_hash)` (idempotency) and `(document_id, id)` for
  reading the log; snapshots `(document_id, created_at DESC)`;
- **invariants in the database:** partial unique "one Owner per workspace" and "one active invitation per email per
  workspace"; a partial index of unread notifications;
- **billing:** unique `external_event_id` of webhook events and `external_payment_id` of payments carry idempotency;
- **autovacuum:** `document_updates` gets constant inserts and bulk deletes by compaction, and `documents` rows are
  rewritten by projections. With the default threshold (20% of the table) dead rows would pile up and slow down
  document loads, so the threshold is 1% for `document_updates` and 5% for `documents`, with `fillfactor = 90` so a row
  update fits on the same page (HOT update) without touching indexes;
- **server settings:** in compose Postgres starts with `shared_buffers`, `effective_cache_size`, `work_mem`
  (`POSTGRES_*` in `.env`), `random_page_cost = 1.1` for SSDs, WAL compression and `pg_stat_statements`; the most
  expensive queries are visible with `SELECT * FROM pg_stat_statements ORDER BY total_exec_time DESC`.

## How a document is stored (CRDT)

1. While a document is open, the gateway keeps the Y.Doc in memory and collects changes. Every 2 seconds (and at
   least every 10 seconds under continuous typing) it merges them into one update and **appends** it to
   `document_updates` together with its author. That single `INSERT … ON CONFLICT DO NOTHING` is the whole write path:
   no row lock and no read of the document state, so concurrent flushes never wait for each other.
2. Every update has a SHA-256 hash with a unique index, so the same change delivered twice is stored once.
3. A debounced `document-projection` job rebuilds the title, the search text and the blocks for the public page from
   the database log (not from an instance's memory, so a lagging gateway instance cannot overwrite a newer projection
   with an older one). Its SHA-256 (`content_hash`) is stored with it; when the new projection has the same hash and
   title (a character typed and deleted), nothing is written, `content_version` does not grow and no indexing or
   revalidation job is queued. If the projection cannot be extracted, the previous one stays; nested lists are walked
   at most 16 levels deep. A retried projection job (failed or stalled attempt) always repeats the fan-out, because the
   earlier attempt may have committed the projection before notifying anyone; saving a version, which projects inline,
   fans out the same way.
   The projection stamps the log rows it applied (`document_updates.projected_at`). Enqueueing the job is a separate
   step after the append and can be lost (queue error, process killed in between), so a sweeper job every 5 minutes
   re-enqueues documents that still have unstamped rows older than 2 minutes.
4. When the log reaches 200 rows, the projection job schedules a `document-compaction` job that merges them with the
   old state into one binary state in `document_states` and deletes exactly the rows it merged, and only rows a
   projection has stamped: an unprojected edit stays in the log until it is projected. Projection and
   compaction of one document take the same transaction-scoped advisory lock, so they never interleave. Because
   appends take no lock, update ids may commit out of order; the log is never treated as "complete up to id N", and a
   row committed late simply stays in the log for the next load.
5. Cold start: the gateway reads the state and the tail of the log in one REPEATABLE READ transaction, one database
   snapshot, so a concurrent compaction cannot lose part of the changes. If the document is already open on another
   gateway instance, the new instance broadcasts its state vector and receives everything not yet in the database.
6. If an append fails, the changes stay in memory and are retried. A room without participants is not closed while it
   has unsaved changes. On shutdown the flush is retried a few times; if the database never answers, it shows up in the
   `collab.unsaved_updates_on_close` log. At most half of the connection pool (`DATABASE_POOL_SIZE`, default 10, so 5)
   is used for flushes at the same time; the rest wait in an in-process queue, and the other half of the pool stays
   for connections and access checks. A CRDT transaction waits up to 10 seconds for a connection instead of Prisma's
   default 2.

## Version history and restore

- An automatic snapshot is taken every 10 minutes of active editing, plus manual snapshots and a backup before every
  restore. Each kind is capped separately: the latest 50 automatic, 30 manual and 20 backups per page, at most 100 in
  total, and the history shows all of them. Saving a manual version when the visible content has not changed since the
  previous manual one (same `content_version`) returns that version instead of writing another copy. Saving and
  restoring versions are limited to 10 requests per minute per user.
- Snapshots are stored **compressed with zstd** (Node's built-in `zlib.zstdCompress`, level 6;
  `document_snapshots.state_encoding` is `RAW` for older rows and `ZSTD` for new ones). Snapshots keep the full Yjs
  state; `gc: false` with `Y.snapshot` is deliberately not used because it would make the document history grow
  without bound.
- Before a manual snapshot or a restore the API asks every gateway instance to flush unsaved edits. If any of them
  fails to write to the database, the operation returns 503 instead of creating a version without the latest edits.
- **Restore locks editing.** A per-document Redis lock (30 s TTL) makes a second concurrent restore get 409. A
  `flush-request` with `reason: 'restore'` makes every gateway close the page's sockets with code 4503 and persist
  pending edits; new connections are refused with 4503 while the lock is held. The restore is applied as a regular CRDT
  update on top of the current state (with a backup snapshot first), broadcast to live sessions, and then
  `restore-finished` releases the gateways. Clients show "Restoring version…", keep the editor read-only and reconnect
  on their own (4503 is outside the fatal 4400–4499 range); the first sync brings the restored content, and edits that
  were still in flight are merged on top instead of being dropped. One edge case remains: a keystroke already in
  flight inside a paragraph that the restore removes is merged into the removed paragraph and is therefore not visible.

## Search

Full-text search over a workspace with permissions applied (the same resolver as the tree).

- The `simple_unaccent` text search configuration (`simple` + `unaccent`) ignores accents both in the index and in the
  query, so "resume" finds "Résumé".
- Every word is a prefix (`word:*`, from 3 characters), so "докум" finds "документ".
- Words of 4+ letters also match other forms of the word through `pg_trgm`: `unaccent(word) <% search_text`
  (`word_similarity`, served by a trigram GIN index on `search_text`, which holds the unaccented title and the first
  50 000 characters). "документи" therefore finds "документ" and "документами".
- Every word must match, as a prefix or as a similar word. Ranking and highlighting use the prefix or a shorter stem,
  so other word forms are highlighted too. `ts_headline` parses only the first 4000 characters.
- Search has its own limit of 60 requests per minute per user.

## Tricky situations

- **Two people type in the same paragraph.** Yjs merges both insertions. We found a bug in `@tiptap/y-tiptap`: with
  our `blockId` attribute the caret jumped back after a remote edit and text came out reversed. The
  `editor/stable-selection.ts` plugin fixes it by restoring the selection from Yjs relative positions.
- **A page is deleted while it is being edited.** The gateway persists unsaved changes and closes the sockets with
  4410; the editor shows that the page was deleted. It can be restored from the trash.
- **A workspace is deleted while pages are open.** Gateways are told to flush and close before the rows go away, and
  once more afterwards for anyone who reconnected in between; its files are removed by a background job with retries.
- **Publishing with unsaved changes.** The frontend does not publish while the socket is offline or local changes are
  unsent. Before publishing, the API asks every gateway instance with the page open to flush, and projects the page
  immediately. An edit still in flight is saved by the next flush, which triggers revalidation on its own.
- **Publishing twice.** Two concurrent publishes return the same address, not an error.
- **The same CRDT change arrives twice.** Yjs ignores it, and the hash keeps it from being duplicated in the database.
- **The same webhook arrives twice.** Events have a unique `external_event_id`: a repeat only increments the delivery
  counter; the payment and the plan change happen exactly once.
- **Two payments for one checkout session** (double click on "Pay" produces two events). The handler first switches
  the session to `COMPLETED` atomically, so the second event creates no second payment and only logs
  `billing.checkout_already_completed`.
- **Several tabs refresh the token at once.** The first request rotates it; the others get a sibling token of the same
  family for 10 seconds instead of an error. Logout revokes the whole refresh family. An already issued access token
  stays valid for the rest of its 15 minutes (the usual price of stateless JWT); a socket opened with it lives no
  longer than the token.

## Comments and mentions

A comment is attached to the block under the cursor and opens a thread: replies, resolve and reopen. Mentions are
typed in the text: `@` opens a list of people who can view the page (arrows, `Enter`/`Tab`, `Esc`). Only the `@Name`
mentions still present in the text are taken, and the backend checks again that each mentioned person can view the
document. Notifications are created by the `notifications` worker with a deduplication key, so a retried job does not
duplicate them. Before creating them the worker re-checks access of all recipients together, with three queries
regardless of their number: someone who was removed from the workspace, restricted, or lost a share learns nothing
about the reply or mention. The inbox shows the current document title only while the person still has access.

## Billing and storage

Three plans: Free, Pro and Team, with limits on members, pages and storage. Payment imitates Stripe: a checkout
session is created, you press "Pay" on the payment page, the mock provider sends an HMAC-signed webhook, and a worker
processes it through a queue. Outside production there is a "Redeliver" button to check idempotency by hand. Over a
limit, creating a page or inviting someone shows an explanation and an upgrade offer, not a 500. Downgrading (TEAM →
PRO, or cancelling to Free) is allowed only when the current members, pages and files fit the lower plan; otherwise
the API answers 409 `PLAN_DOWNGRADE_BLOCKED` and says what has to shrink. The webhook applies the plan without another
check, because the payment already happened. People a single page is shared with are guests and do not count as
members.

A `subscription.deleted` event is applied only if its id matches the workspace's current subscription, so a late
event about an old subscription does not downgrade a new one.

Storage is counted as used: `storage_used_bytes` grows when an upload is confirmed. The browser uploads to a temporary
`uploads/…` key; on confirmation the server checks size, type and signature and copies exactly the checked version
(by ETag) to the permanent key, so reusing the presigned URL afterwards cannot swap the file. A public page serves only
images present in its published content, checked against the cached sanitised blocks. The `storage-cleanup` job
(BullMQ, every 15 minutes) removes unfinished uploads older than 15 minutes and files that no page of the workspace
and no version of their document has referenced for more than a day. References are checked incrementally: at most
2000 files per run, the least recently checked first, and a referenced file is not checked again for a day. Deleting
a workspace removes all its files in a background job (`cleanup-workspace-storage`, retried on storage errors).

## Security

- **XSS.** Block content is sanitised on the server before projection: only known block types and marks, links only
  `http`, `https` and `mailto`, invisible characters stripped. The public page renders from the block tree without
  `dangerouslySetInnerHTML`. Comment bodies are sanitised once and stored as plain text (no double-escaped entities).
- **Validation.** class-validator DTOs on every endpoint plus form validation on the frontend.
- **IDOR.** Every document request goes through the permission resolver; someone else's id gives 404.
- **Tokens.** Asymmetric signing (Ed25519): only the API has `JWT_PRIVATE_KEY`; collab, worker and the Next.js edge
  only verify. Tokens are verified with `algorithms: ['EdDSA']`, so an HS256 token "signed" with the public key is
  rejected.
- **Internal secrets.** One secret per purpose: `INTERNAL_API_SECRET` for Next.js → API calls (rate-limit bypass for
  public pages and images, slug checks), `FRONTEND_REVALIDATE_SECRET` only for revalidation, `BILLING_WEBHOOK_SECRET`
  for webhooks.
- **Client IP.** Next.js keeps a client-sent `X-Forwarded-For` and forwards it to the API, which trusts the Next.js
  container. `frontend/server/client-ip.cjs` is preloaded with `node --require` (dev, start, Docker, CI) and replaces
  the header with the TCP peer address, or with the entry added by the `TRUSTED_PROXY_HOPS` proxies in front of
  Next.js, so per-IP limits cannot be bypassed by rotating the header.
- **Correlation ids.** `x-correlation-id` is accepted only as a UUID, on the frontend and the backend; anything else is
  replaced with a new UUID, so clients cannot inject arbitrary strings into logs.
- **Redirect after sign-in.** `?next=` is accepted only as a same-site path: values with control characters or `\` are
  rejected, the rest is parsed as a URL and must stay on the same origin.
- **API paths from Server Actions and loaders.** Ids from Server Action arguments or route params are put into API
  paths only through `apiPath`, which allows `[A-Za-z0-9_-]` only. The server API client also rejects `.`, `..` and
  encoded `/`, `\`, `.` segments.
- **Collab gateway against a malicious client.** Two token buckets per connection: 50 messages per second (burst 300)
  and 256 KB per second (burst 8 MB, enough for an offline sync); exceeding them closes the socket with 4529 and the
  client reconnects. A document is limited to 16 MB of Yjs state: the gateway keeps an estimate, measures exactly only
  near the limit, and an update that would exceed it is not applied and closes the socket with 4413 ("Page too
  large"). Awareness state is limited to 4 KB with only `user` (the name is set by the server) and `cursor`. Messages
  sent before the room has loaded are limited by the same burst. A client that does not read its socket is dropped
  when more than 32 MB are queued for it.
- **Gateway handshake.** The ticket is verified first (signature only, no database), so forged or expired tickets get
  401 without using the shared handshake limit (200 per second). Then per-user limits apply: 2 handshakes per second
  (burst 20) and at most 50 open sockets per instance; above them 429 with `Retry-After`. Only then the database is
  queried.
- **Rate limits** live in Redis:
  - sign-in counts only failures: 5 per 15 minutes per account (email); a successful sign-in resets the counter. A
    spike of failures (300 per minute) logs `auth.login_failure_spike` for alerting;
  - sign-up: 10 per minute per client IP;
  - token refresh: 30 per minute per refresh token;
  - search: 60 per minute per user;
  - saving and restoring versions: 10 per minute per user;
  - creating share links: 10 per minute per user; sharing by email: 30 per minute per user; other authenticated
    requests: 300 per minute per user; anonymous requests are counted per IP;
  - public pages and images are requested by Next.js on behalf of all visitors, so requests carrying
    `x-internal-secret` (`INTERNAL_API_SECRET`) are not limited (`@UnthrottledForInternalCaller`); direct anonymous
    requests are. Caches (ISR in Next and the versioned Redis cache) absorb the load.
- **Logs.** `authorization`, `cookie` and `x-share-token` headers are stripped from request logs.
- **Ports in Docker.** Only ports the browser needs are published: Next.js, the collab gateway and the MinIO S3 port
  (for presigned URLs). Postgres, Redis (no password), the API and the MinIO console listen only on `127.0.0.1` of the
  host (`INTERNAL_BIND_ADDRESS`).
- **Password hash.** `password_hash` is read only during sign-in; every other user query selects `id`, `email`, `name`
  and `avatarUrl` only (`publicUserSelect`).
- **Other.** argon2 passwords, helmet, CORS allow-list, presigned URLs with size and type checks and a signature check
  of the first bytes (PNG, JPEG, GIF, WebP). Next.js sends `X-Frame-Options: DENY`, a CSP with
  `frame-ancestors 'none'` and `object-src 'none'`, `nosniff`, `Referrer-Policy` and `Permissions-Policy`. Swagger is
  disabled on staging. Sign-up answers 409 for a taken email: without email verification this cannot be hidden.

## Logs, metrics, cache

- Logs are JSON (pino) with a `correlationId` that flows from the edge middleware through the API into the queues.
  Key events have stable names: `document.published`, `collab.projected`, `collab.version_restored`,
  `billing.plan_changed`, `auth.refresh_token_reuse` and others.
- `/metrics` in Prometheus format: HTTP, WebSocket connections, CRDT flush duration, rejected handshakes and replayed
  tickets (`collab_tickets_replayed_total`), on both the API and the collab port. With `METRICS_TOKEN` (mandatory on
  staging and production), requests without `Authorization: Bearer …` get 401.
- Expired refresh tokens are deleted by the `auth-cleanup` job (BullMQ, hourly) in batches of 5000, at most 20 batches
  per run. Revoked but unexpired tokens stay, because they detect reuse of a stolen token.
- The document tree is cached in Redis per workspace (shared by all members; each member's visibility is applied on
  top) and invalidated on any structural or restriction change. Public pages are cached in Next (cleared by
  revalidation) and in the versioned Redis cache of the API. Caches live in a separate Redis (`redis-cache`,
  `REDIS_CACHE_URL`; without it the main one), while pub/sub, BullMQ and rate limits stay in the main `noeviction`
  Redis. The cache Redis uses `volatile-lru`, not `allkeys-lru`: version counters have no TTL and evicting one would
  reset the version and resurrect a stale entry. A cache miss is filled by one request (`SET NX` on a fill key); the
  others wait up to a second. The versioned cache reads version and value with one Lua script; scripts are registered
  with `defineCommand` and run as `EVALSHA`.

## Tests

```bash
cd backend  && npm test            # unit
cd backend  && npm run test:e2e    # API + WebSocket, needs Postgres, Redis and MinIO from .env.test
cd frontend && npm test            # components and utilities
cd frontend && npm run test:e2e    # Playwright, needs the running stack
```

- **Unit (backend):** permission resolution with restrictions and inheritance (single page, whole tree, very deep
  trees), the visible tree, moving pages out of restrictions, restricting a page, search terms and permission
  filtering; CRDT merge (order, duplicates, convergence of three copies), append/projection/compaction (late rows,
  lagging instances, deleted authors, deep nesting, failing projections), background projection and compaction jobs,
  zstd snapshots, restore locking (409, 4503 close, refused joins, lock released on failure), workspace deletion order;
  webhook idempotency, sanitisation, Ed25519 tokens and collab tickets, deployment secret checks, correlation ids,
  abuse limits of the gateway, rate limits, caches, version history limits, storage cleanup.
- **Backend e2e and Playwright cover the three scenarios from the specification:**
  1. workspace → page → invited Viewer who cannot edit in the UI, through the API or through the socket;
  2. two people edit one page at once and no change is lost (plus offline merge and deletion during editing);
  3. publish → public page through SSR/ISR → after an edit it shows the new text; an unpublished slug answers 404,
     also to `HEAD`.
- Further e2e suites cover files in a real MinIO, hardening after reviews (`hardening`, `review-fixes`,
  `second-review`), performance (`performance`) and collab tickets (`collab-ticket`).
- **Frontend (vitest):** Ed25519 verification in the middleware, the 404 rewrite for unknown slugs, client IP from
  `X-Forwarded-For`, correlation ids, the collab session hook under StrictMode and the restoring state, the workspace
  access control in the share panel, routes and API paths, connection status, reconnect jitter, security headers.

Current counts: backend unit 258 tests in 29 files, frontend vitest 110 tests in 20 files, backend e2e 11 files,
Playwright 6 scenarios in 5 files.

CI on every push and PR: lint, typecheck, unit, build and e2e separately for backend and frontend. For e2e CI builds
MinIO, and the frontend job starts the whole stack and runs Playwright.

## Not done, or done differently with more time

- Real emails are not sent: the mock mailer logs them, and invitations appear in the app inbox.
- An invitation is accepted from the inbox when the account email matches the invited address, and emails are not
  verified at sign-up, so someone could register an invited address first. With real email I would add verification or
  accept invitations only via the token from the email.
- Several gateway instances synchronise through Redis. An edit received from another instance is kept as unconfirmed
  until its author reports it as persisted; if no confirmation arrives within 20 seconds (the author crashed) or the
  session closes, the receiver persists it itself (duplicates are harmless). Covered by an e2e test with two gateways
  and unit tests with a "crashing" author, but not exercised under load.
- If a gateway instance crashes, its live-session marker in Redis stays until its TTL (a day, extended by each
  flush). Publishing such a page waits 3 seconds for an answer and then continues.
- Rate limits per IP rely on `TRUSTED_PROXY_HOPS` being set correctly for the proxies in front of Next.js.
- The CSP does not restrict `script-src`: that needs a nonce per request in Next, which disables the static part of
  pages. XSS protection relies on server-side sanitisation and rendering without `dangerouslySetInnerHTML`.
- No Postman collection: Swagger is complete, and `/api/docs-json` imports into Postman.
- With more data I would move search to Meilisearch and run the gateway load test regularly.

## Load test

Run by hand on the local Docker stack: one Mac (8 cores, 16 GB), Docker Desktop, one instance of each service, load
generators (autocannon and Node y-websocket clients) on the same machine. The numbers show orders of magnitude for one
instance, not the system's ceiling. They were measured before the projection moved to a background job; the write path
is lighter now and has not been re-measured.

**Public page** (200 paragraphs, ~80 KB HTML):

| Scenario | Requests/s | p50 / p99 | Result |
|---|---|---|---|
| Through Next, 50 connections | 581–665 | 68–75 / 147–223 ms | all 200 |
| Through Next, 200 connections | 645 | 158 / 401 ms | 184 timeouts of ~19.3k |
| API directly, with the internal secret | 1384 | 32 / 75 ms | all 200 |
| API anonymously | — | — | first 300 → 200, then 429 |

Next serves the page from cache (`x-nextjs-cache: HIT`) and Postgres is almost idle; the ceiling is one Next process
on one core.

**REST from 99 users** (tree, document, search, notifications): ~860–890 requests/s, all 200, p50 45–56 ms, p99
178–301 ms. Search is the most expensive for the database: ~600 searches per second keep Postgres at ~190% CPU, other
endpoints 2–25%.

**Collaborative editing** (each editor types ~3 characters per second and moves the cursor; latency from keystroke to
the character appearing for another client):

| Scenario | Sockets | Keystrokes/s | p50 / p95 / p99 | Converged / saved |
|---|---|---|---|---|
| 38 rooms × 5 editors | 228 | 570 | 1 / 4 / 18 ms | 38/38, 38/38 |
| 1 room, 50 editors | 51 | 150 | 2 / 13 / 59 ms | 1/1, 1/1 |
| Both together | 279 | 720 | 21 / 222 / 358 ms | 39/39, 39/39 |

Merging updates over 40 ms cut Redis messages from 87 389 to 40 757 (−53%) under the same load. Under full load the
gateway uses one core, so one instance tops out around 700 keystrokes per second; beyond that rooms need to be spread
across instances. A reconnect storm of 800 sockets synchronised in 2.3 s (p50 1.2 s) with the handshake limit
answering 503 to 592 of them first; 200 concurrent requests after a cache invalidation made 1–2 database queries.

## Scaling

**Already done:**
- the editing write path is a single append with no lock; projection and compaction are debounced background jobs;
- flushes are limited to half the connection pool, a CRDT transaction waits up to 10 seconds for a connection,
  `DATABASE_POOL_SIZE` sets the pool size;
- edits within 40 ms are merged with `Y.mergeUpdates` before publishing to Redis;
- the gateway accepts at most 200 handshakes per second (burst 400) and answers 503 with `Retry-After` before any
  database query, plus 2 per second and 50 open sockets per user; clients reconnect with jittered backoff;
- BullMQ workers run in a separate `worker` container; the API only enqueues;
- caches in a separate Redis with `volatile-lru`; a cache miss is filled by one request;
- PgBouncer in transaction mode; the code uses no session features (advisory locks are transaction-scoped, no
  `LISTEN`/`NOTIFY`, no session `SET`);
- access re-checks in the gateway touch only the affected users and documents, batched (`permissionsAmong`);
- version snapshots are capped and zstd-compressed; storage cleanup is incremental.

**What hits a wall next, and what I would do:**
- All events of all documents go through one Redis channel `collab:events`, heard by every gateway and API process. I
  would route sockets to an instance by `documentId` (consistent hashing on `/collab/:id`) and use a channel per
  document; that also enables presence across instances (awareness is not relayed through Redis today).
- `'use cache'` in Next keeps data in each instance's memory, while `POST /api/revalidate` reaches one instance. Several
  replicas need a shared cache handler (Redis) or revalidation fan-out.
- Pages are served with `Cache-Control: s-maxage=3600, stale-while-revalidate`: a CDN in front of Next would keep them
  for an hour, and on-demand revalidation does not purge it. A purge by surrogate key or a shorter `s-maxage` is needed.
- Images go Next → API → presigned URL in a single-node MinIO. I would serve published images through a CDN at stable
  URLs and move to S3 or distributed MinIO.
- For search: a Postgres read replica, then Meilisearch.
