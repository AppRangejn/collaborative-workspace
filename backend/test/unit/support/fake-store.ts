type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

const matches = (row: Row, where: Where): boolean =>
  Object.entries(where).every(([key, expected]) => {
    const actual = row[key];
    if (expected && typeof expected === 'object' && !(expected instanceof Date)) {
      const condition = expected as { lt?: number; lte?: number; not?: unknown; in?: unknown[] };
      if ('in' in condition) return (condition.in ?? []).includes(actual);
      if ('not' in condition) return actual !== condition.not;
      if (condition.lt !== undefined) return (actual as number) < condition.lt;
      if (condition.lte !== undefined) return (actual as number) <= condition.lte;
    }
    return actual === expected;
  });

const applyData = (row: Row, data: Row): void => {
  for (const [key, value] of Object.entries(data)) {
    if (value && typeof value === 'object' && 'increment' in value) {
      row[key] = (row[key] as number) + (value as { increment: number }).increment;
    } else {
      row[key] = value;
    }
  }
};

const pick = (row: Row, select?: Record<string, boolean>): Row =>
  select ? Object.fromEntries(Object.keys(select).map((key) => [key, row[key]])) : { ...row };

export class FakeTable {
  rows: Row[] = [];
  private sequence = 0;

  constructor(
    private readonly uniqueKeys: string[][],
    private readonly defaults: () => Row = () => ({}),
  ) {}

  private violates(candidate: Row): boolean {
    return this.uniqueKeys.some((keys) =>
      this.rows.some((row) => keys.every((key) => row[key] !== undefined && row[key] === candidate[key])),
    );
  }

  insert(data: Row): Row {
    const row = { id: `id-${++this.sequence}`, ...this.defaults(), ...data };
    if (this.violates(row)) throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
    this.rows.push(row);
    return row;
  }

  createMany = async ({ data, skipDuplicates }: { data: Row[]; skipDuplicates?: boolean }) => {
    let count = 0;
    for (const item of data) {
      const candidate = { ...this.defaults(), ...item };
      if (this.violates(candidate)) {
        if (skipDuplicates) continue;
        throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
      }
      this.insert(item);
      count++;
    }
    return { count };
  };

  create = async ({ data }: { data: Row }) => this.insert(data);

  findUnique = async ({ where, select }: { where: Where; select?: Record<string, boolean> }) => {
    const row = this.rows.find((r) => matches(r, where));
    return row ? pick(row, select) : null;
  };

  findUniqueOrThrow = async (args: { where: Where; select?: Record<string, boolean> }) => {
    const row = await this.findUnique(args);
    if (!row) throw Object.assign(new Error('Not found'), { code: 'P2025' });
    return row;
  };

  findMany = async ({ where = {}, select }: { where?: Where; select?: Record<string, boolean> } = {}) =>
    this.rows.filter((r) => matches(r, where)).map((r) => pick(r, select));

  count = async ({ where = {} }: { where?: Where } = {}) => this.rows.filter((r) => matches(r, where)).length;

  update = async ({ where, data, select }: { where: Where; data: Row; select?: Record<string, boolean> }) => {
    const row = this.rows.find((r) => matches(r, where));
    if (!row) throw Object.assign(new Error('Not found'), { code: 'P2025' });
    applyData(row, data);
    return pick(row, select);
  };

  updateMany = async ({ where, data }: { where: Where; data: Row }) => {
    const rows = this.rows.filter((r) => matches(r, where));
    rows.forEach((row) => applyData(row, data));
    return { count: rows.length };
  };

  upsert = async ({ where, create, update }: { where: Where; create: Row; update: Row }) => {
    const row = this.rows.find((r) => matches(r, where));
    if (row) {
      applyData(row, update);
      return row;
    }
    return this.insert(create);
  };

  deleteMany = async ({ where }: { where: Where }) => {
    const before = this.rows.length;
    this.rows = this.rows.filter((r) => !matches(r, where));
    return { count: before - this.rows.length };
  };

  snapshot(): Row[] {
    return this.rows.map((row) => ({ ...row }));
  }

  restore(rows: Row[]): void {
    this.rows = rows;
  }
}

export type FakeDatabase<T extends Record<string, FakeTable>> = T & {
  queries: string[];
  $queryRaw(strings: TemplateStringsArray): Promise<unknown[]>;
  $executeRaw(strings: TemplateStringsArray): Promise<number>;
  $transaction<R>(fn: ((tx: FakeDatabase<T>) => Promise<R>) | Promise<unknown>[], options?: unknown): Promise<R>;
};

export function fakeDatabase<T extends Record<string, FakeTable>>(tables: T): FakeDatabase<T> {
  const queries: string[] = [];
  const client: FakeDatabase<T> = {
    ...tables,
    queries,
    $queryRaw: async (strings: TemplateStringsArray) => {
      queries.push(strings.join('?'));
      return [];
    },
    $executeRaw: async (strings: TemplateStringsArray) => {
      queries.push(strings.join('?'));
      return 0;
    },
    $transaction: async <R>(fn: ((tx: FakeDatabase<T>) => Promise<R>) | Promise<unknown>[]): Promise<R> => {
      if (Array.isArray(fn)) return (await Promise.all(fn)) as R;
      const saved = Object.fromEntries(Object.entries(tables).map(([name, table]) => [name, table.snapshot()]));
      try {
        return await fn(client);
      } catch (error) {
        for (const [name, rows] of Object.entries(saved)) tables[name as keyof T]!.restore(rows);
        throw error;
      }
    },
  };
  return client;
}
