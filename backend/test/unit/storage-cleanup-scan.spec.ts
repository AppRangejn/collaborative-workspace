import { describe, expect, it, vi } from 'vitest';
import {
  STORAGE_CLEANUP_PAGE_SIZE,
  STORAGE_REFERENCE_CHECKS_PER_RUN,
  STORAGE_REFERENCE_RECHECK_MS,
  UNREFERENCED_ATTACHMENT_GRACE_MS,
} from '../../src/constants/index.js';
import { AttachmentStatus } from '../../src/generated/prisma/enums.js';
import { AttachmentsCleanupService } from '../../src/modules/documents/attachments-cleanup.service.js';

const DAY = 24 * 60 * 60 * 1000;
const START = new Date('2026-12-14T12:00:00Z').getTime();

interface Row {
  id: string;
  workspaceId: string;
  documentId: string;
  storageKey: string;
  sizeBytes: bigint;
  status: AttachmentStatus;
  uploadedAt: Date;
  referenceCheckedAt: Date;
}

interface Where {
  status?: AttachmentStatus;
  uploadedAt?: { lt: Date };
  referenceCheckedAt?: { lt: Date };
  id?: string | { in: string[] };
}

function store(count: number, referenced: (index: number) => boolean, workspaces = 1) {
  const rows: Row[] = Array.from({ length: count }, (_, index) => ({
    id: `a${String(index).padStart(6, '0')}`,
    workspaceId: `w${index % workspaces}`,
    documentId: `d${index % workspaces}`,
    storageKey: `key-${index}`,
    sizeBytes: 10n,
    status: AttachmentStatus.UPLOADED,
    uploadedAt: new Date(START - 2 * DAY),
    referenceCheckedAt: new Date(START - 2 * DAY),
  }));
  const referencedIds = new Set(rows.filter((_, index) => referenced(index)).map((row) => row.id));
  const matches = (row: Row, where: Where) =>
    (where.status === undefined || row.status === where.status) &&
    (where.uploadedAt === undefined || row.uploadedAt < where.uploadedAt.lt) &&
    (where.referenceCheckedAt === undefined || row.referenceCheckedAt < where.referenceCheckedAt.lt) &&
    (where.id === undefined || (typeof where.id === 'string' ? row.id === where.id : where.id.in.includes(row.id)));

  const contentScans: string[][] = [];
  const deleteMany = ({ where }: { where: Where }) => {
    const before = rows.length;
    for (let i = rows.length - 1; i >= 0; i--) if (matches(rows[i]!, where)) rows.splice(i, 1);
    return Promise.resolve({ count: before - rows.length });
  };
  const prisma = {
    attachment: {
      findMany: ({ where, take }: { where: Where; take?: number }) => {
        if (where.status !== AttachmentStatus.UPLOADED) return Promise.resolve([]);
        const page = rows
          .filter((row) => matches(row, where))
          .sort((a, b) => a.referenceCheckedAt.getTime() - b.referenceCheckedAt.getTime() || a.id.localeCompare(b.id))
          .slice(0, take);
        return Promise.resolve(page.map((row) => ({ ...row })));
      },
      updateMany: ({ where, data }: { where: Where; data: { referenceCheckedAt: Date } }) => {
        let count = 0;
        for (const row of rows) {
          if (matches(row, where)) {
            row.referenceCheckedAt = data.referenceCheckedAt;
            count += 1;
          }
        }
        return Promise.resolve({ count });
      },
      deleteMany,
    },
    documentSnapshot: { findMany: () => Promise.resolve([]) },
    $queryRaw: (_sql: TemplateStringsArray, workspaceIds: string[]) => {
      contentScans.push(workspaceIds);
      return Promise.resolve(
        rows.filter((row) => workspaceIds.includes(row.workspaceId) && referencedIds.has(row.id)).map((row) => ({ id: row.id })),
      );
    },
    $transaction: (work: (tx: unknown) => Promise<unknown>) =>
      work({ attachment: { deleteMany }, $executeRaw: () => Promise.resolve(1) }),
  };
  const storage = { deleteObject: vi.fn(() => Promise.resolve()), listOlderThan: () => Promise.resolve([]) };
  const planLimits = { lockPlan: () => Promise.resolve() };
  const service = new AttachmentsCleanupService(prisma as never, storage as never, planLimits as never);
  return { service, rows, contentScans, storage };
}

describe('the storage cleanup checks references incrementally instead of rescanning every file on every run', () => {
  it('removes unreferenced files and does not check the kept ones again within a day', async () => {
    const { service, rows, contentScans, storage } = store(10, (index) => index % 2 === 0);

    const first = await service.run(START);
    expect(first.checkedAttachments).toBe(10);
    expect(first.removedAttachments).toBe(5);
    expect(storage.deleteObject).toHaveBeenCalledTimes(5);
    expect(rows).toHaveLength(5);

    contentScans.length = 0;
    const second = await service.run(START + 15 * 60 * 1000);
    expect(second.checkedAttachments).toBe(0);
    expect(contentScans).toHaveLength(0);

    const nextDay = await service.run(START + STORAGE_REFERENCE_RECHECK_MS + 1);
    expect(nextDay.checkedAttachments).toBe(5);
    expect(nextDay.removedAttachments).toBe(0);
  });

  it('one run checks at most the per-run cap, and the next run continues with the files checked longest ago', async () => {
    const total = STORAGE_REFERENCE_CHECKS_PER_RUN + 300;
    const { service, rows } = store(total, () => true);

    const first = await service.run(START);
    expect(first.checkedAttachments).toBe(STORAGE_REFERENCE_CHECKS_PER_RUN);
    const second = await service.run(START + 15 * 60 * 1000);
    expect(second.checkedAttachments).toBe(300);
    expect(rows.every((row) => row.referenceCheckedAt.getTime() >= START)).toBe(true);
  });

  it('scans the content of a workspace once per run, not once per page of files', async () => {
    const { service, contentScans } = store(STORAGE_CLEANUP_PAGE_SIZE * 3, () => true, 2);
    await service.run(START);
    expect(contentScans.flat().sort()).toEqual(['w0', 'w1']);
  });

  it('leaves files uploaded less than a day ago alone', async () => {
    const { service, rows } = store(3, () => false);
    for (const row of rows) row.uploadedAt = new Date(START - UNREFERENCED_ATTACHMENT_GRACE_MS + 60_000);
    const result = await service.run(START);
    expect(result.checkedAttachments).toBe(0);
    expect(rows).toHaveLength(3);
  });
});
