import type { TableClient } from '@azure/data-tables';
import { describe, expect, it } from 'vitest';
import { purgeOlderThan, tableCounters } from './store';

/** Just enough of TableClient: entities with ETags, 404 on a miss, 409/412 on a lost race. */
function fakeTable() {
  const rows = new Map<string, { n: number; etag: string }>();
  let version = 0;
  const fail = (statusCode: number) => Object.assign(new Error(String(statusCode)), { statusCode });
  const toNumber = (n: { value: string }) => Number(n.value);
  return {
    rows,
    async getEntity(p: string, r: string) {
      await Promise.resolve();
      const row = rows.get(`${p}/${r}`);
      if (!row) throw fail(404);
      return { partitionKey: p, rowKey: r, ...row };
    },
    async createEntity(e: { partitionKey: string; rowKey: string; n: { value: string } }) {
      await Promise.resolve();
      const key = `${e.partitionKey}/${e.rowKey}`;
      if (rows.has(key)) throw fail(409);
      rows.set(key, { n: toNumber(e.n), etag: String(++version) });
    },
    async updateEntity(e: { partitionKey: string; rowKey: string; n: { value: string } }, _mode: string, { etag }: { etag: string }) {
      await Promise.resolve();
      const key = `${e.partitionKey}/${e.rowKey}`;
      if (rows.get(key)?.etag !== etag) throw fail(412);
      rows.set(key, { n: toNumber(e.n), etag: String(++version) });
    },
  };
}

describe('tableCounters', () => {
  it('never passes the max under concurrent requests', async () => {
    const table = fakeTable();
    const counters = tableCounters(table as unknown as TableClient);
    const results = await Promise.all(Array.from({ length: 6 }, () => counters.add('p', 'r', 1, 4)));
    expect(results.filter(Boolean)).toHaveLength(4);
    expect(table.rows.get('p/r')?.n).toBe(4);
  });

  it('always accepts a refund', async () => {
    const table = fakeTable();
    const counters = tableCounters(table as unknown as TableClient);
    await counters.add('p', 'r', 3, 3);
    expect(await counters.add('p', 'r', -2, 3)).toBe(true);
    expect(table.rows.get('p/r')?.n).toBe(1);
  });

  it('never refunds below 0', async () => {
    const table = fakeTable();
    const counters = tableCounters(table as unknown as TableClient);
    await counters.add('p', 'r', -2);
    expect(table.rows.get('p/r')?.n).toBe(0);
  });
});

describe('purgeOlderThan', () => {
  it('deletes the rows the cutoff query returns', async () => {
    const deleted: string[] = [];
    let filter = '';
    const table = {
      async *listEntities(o: { queryOptions: { filter: string } }) {
        filter = o.queryOptions.filter;
        yield { partitionKey: 'p', rowKey: 'a' };
        yield { partitionKey: 'p', rowKey: 'b' };
      },
      async deleteEntity(p: string, r: string) {
        deleted.push(`${p}/${r}`);
      },
    };
    expect(await purgeOlderThan(table as unknown as TableClient, 2, Date.parse('2026-11-24T00:00:00Z'))).toBe(2);
    expect(filter).toBe("Timestamp lt datetime'2026-11-22T00:00:00.000Z'");
    expect(deleted).toEqual(['p/a', 'p/b']);
  });

  it('skips rows another purge already deleted', async () => {
    const table = {
      async *listEntities() {
        yield { partitionKey: 'p', rowKey: 'a' };
        yield { partitionKey: 'p', rowKey: 'b' };
      },
      async deleteEntity(_p: string, r: string) {
        if (r === 'a') throw Object.assign(new Error('gone'), { statusCode: 404 });
      },
    };
    expect(await purgeOlderThan(table as unknown as TableClient, 2)).toBe(1);
  });
});
