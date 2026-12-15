import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  COLLAB_AUTO_SNAPSHOTS_KEPT,
  COLLAB_MANUAL_SNAPSHOTS_KEPT,
  COLLAB_RESTORE_BACKUPS_KEPT,
  COLLAB_VERSIONS_LISTED,
  YDOC_FIELDS,
} from '../../src/constants/index.js';
import { SnapshotReason } from '../../src/generated/prisma/enums.js';
import { DocumentVersionsService } from '../../src/modules/collab-gateway/persistence/document-versions.service.js';

const DOC = 'doc-1';

interface SnapshotRow {
  id: string;
  documentId: string;
  reason: SnapshotReason;
  contentVersion: number;
  title: string;
  createdAt: Date;
  createdById: string | null;
}

interface SnapshotWhere {
  documentId?: string;
  reason?: SnapshotReason;
  id?: { in: string[] };
}

function pageDoc(): Y.Doc {
  const doc = new Y.Doc();
  doc.getText(YDOC_FIELDS.TITLE).insert(0, 'Page');
  return doc;
}

function setup() {
  let rows: SnapshotRow[] = [];
  let sequence = 0;
  const page = { contentVersion: 1 };
  const matching = (where: SnapshotWhere) =>
    rows.filter(
      (row) =>
        (where.documentId === undefined || row.documentId === where.documentId) &&
        (where.reason === undefined || row.reason === where.reason) &&
        (where.id === undefined || where.id.in.includes(row.id)),
    );
  const newestFirst = (where: SnapshotWhere) =>
    matching(where).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const prisma = {
    document: { findUniqueOrThrow: vi.fn(() => Promise.resolve({ contentVersion: page.contentVersion })) },
    documentSnapshot: {
      create: vi.fn(({ data }: { data: Omit<SnapshotRow, 'id' | 'createdAt'> }) => {
        sequence += 1;
        const row = { ...data, id: `snap-${sequence}`, createdAt: new Date(Date.UTC(2026, 0, 1) + sequence * 1000) };
        rows.push(row);
        return Promise.resolve({ ...row, createdBy: null });
      }),
      findFirst: vi.fn(({ where }: { where: SnapshotWhere }) => {
        const latest = newestFirst(where)[0];
        return Promise.resolve(latest ? { ...latest, createdBy: null } : null);
      }),
      findMany: vi.fn(({ where, skip = 0, take }: { where: SnapshotWhere; skip?: number; take?: number }) =>
        Promise.resolve(newestFirst(where).slice(skip, take === undefined ? undefined : skip + take)),
      ),
      deleteMany: vi.fn(({ where }: { where: SnapshotWhere }) => {
        const doomed = new Set(matching(where).map((row) => row.id));
        rows = rows.filter((row) => !doomed.has(row.id));
        return Promise.resolve({ count: doomed.size });
      }),
    },
  };
  const store = {
    load: vi.fn(() => Promise.resolve({ doc: pageDoc(), pendingUpdates: 0 })),
    project: vi.fn(() => Promise.resolve(null)),
  };
  const bus = { requestFlush: vi.fn(() => Promise.resolve('flushed')) };
  const service = new DocumentVersionsService(prisma as never, store as never, bus as never, {} as never, {
    project: store.project,
  } as never);

  const save = async (reason: SnapshotReason, times: number) => {
    for (let i = 0; i < times; i++) {
      page.contentVersion += 1;
      const doc = pageDoc();
      await service.createSnapshot(DOC, doc, reason, 'editor');
      doc.destroy();
    }
  };

  return { service, prisma, store, bus, page, save, rows: () => rows };
}

describe('version history stays bounded', () => {
  it.each([
    [SnapshotReason.AUTO, COLLAB_AUTO_SNAPSHOTS_KEPT],
    [SnapshotReason.MANUAL, COLLAB_MANUAL_SNAPSHOTS_KEPT],
    [SnapshotReason.BEFORE_RESTORE, COLLAB_RESTORE_BACKUPS_KEPT],
  ])('keeps only the newest %s versions of a page', async (reason, kept) => {
    const { save, rows } = setup();

    await save(reason, kept + 5);

    const left = rows().filter((row) => row.reason === reason);
    expect(left).toHaveLength(kept);
    expect(left.map((row) => row.id)).not.toContain('snap-1');
    expect(left.map((row) => row.id)).toContain(`snap-${kept + 5}`);
  });

  it('pruning one kind of version never removes another kind', async () => {
    const { save, rows } = setup();

    await save(SnapshotReason.MANUAL, COLLAB_MANUAL_SNAPSHOTS_KEPT);
    await save(SnapshotReason.BEFORE_RESTORE, COLLAB_RESTORE_BACKUPS_KEPT);
    await save(SnapshotReason.AUTO, COLLAB_AUTO_SNAPSHOTS_KEPT * 2);

    expect(rows().filter((row) => row.reason === SnapshotReason.MANUAL)).toHaveLength(COLLAB_MANUAL_SNAPSHOTS_KEPT);
    expect(rows().filter((row) => row.reason === SnapshotReason.BEFORE_RESTORE)).toHaveLength(COLLAB_RESTORE_BACKUPS_KEPT);
  });

  it('a page never holds more versions than the history lists, so none is hidden', async () => {
    const { service, save, rows } = setup();

    await save(SnapshotReason.MANUAL, COLLAB_MANUAL_SNAPSHOTS_KEPT + 10);
    await save(SnapshotReason.BEFORE_RESTORE, COLLAB_RESTORE_BACKUPS_KEPT + 10);
    await save(SnapshotReason.AUTO, COLLAB_AUTO_SNAPSHOTS_KEPT + 10);

    expect(rows()).toHaveLength(COLLAB_VERSIONS_LISTED);
    expect(await service.list(DOC)).toHaveLength(COLLAB_VERSIONS_LISTED);
  });

  it('saving a version again without edits returns the saved one instead of adding a row', async () => {
    const { service, prisma, store, bus, page, rows } = setup();

    const first = await service.createFromStorage(DOC, SnapshotReason.MANUAL, 'editor');
    const again = await service.createFromStorage(DOC, SnapshotReason.MANUAL, 'editor');

    expect(again.id).toBe(first.id);
    expect(rows()).toHaveLength(1);
    expect(store.load).toHaveBeenCalledTimes(1);
    expect(bus.requestFlush.mock.invocationCallOrder[1]).toBeLessThan(prisma.documentSnapshot.findFirst.mock.invocationCallOrder[1]!);

    page.contentVersion += 1;
    const edited = await service.createFromStorage(DOC, SnapshotReason.MANUAL, 'editor');

    expect(edited.id).not.toBe(first.id);
    expect(rows()).toHaveLength(2);
  });

  it('an autosave of the same content does not replace an explicit save', async () => {
    const { service, save, rows } = setup();
    await save(SnapshotReason.AUTO, 1);

    const manual = await service.createFromStorage(DOC, SnapshotReason.MANUAL, 'editor');

    expect(manual.reason).toBe(SnapshotReason.MANUAL);
    expect(rows().map((row) => row.reason)).toEqual([SnapshotReason.AUTO, SnapshotReason.MANUAL]);
  });
});
