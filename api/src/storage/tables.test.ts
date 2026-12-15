import { TableClient } from '@azure/data-tables';
import { describe, expect, it, vi } from 'vitest';
import { openTable, tableCounters } from './tables';

const credential = { getToken: vi.fn() };
vi.mock('../identity', () => ({ azureCredential: () => credential }));

describe('openTable', () => {
  it('uses the managed identity for an account URL, and the connection string otherwise', async () => {
    vi.spyOn(TableClient.prototype, 'createTable').mockResolvedValue(undefined);
    const byUrl = await openTable('https://acct.table.core.windows.net/', 'turns');
    expect(byUrl.url).toBe('https://acct.table.core.windows.net/');
    expect(byUrl.tableName).toBe('turns');
    expect((byUrl as unknown as { credential: unknown }).credential).toBe(credential);
    const byKey = await openTable(
      'DefaultEndpointsProtocol=https;AccountName=acct;AccountKey=a2V5;EndpointSuffix=core.windows.net',
      'turns',
    );
    expect(byKey.url).toBe('https://acct.table.core.windows.net');
    expect((byKey as unknown as { credential: unknown }).credential).not.toBe(credential);
  });
});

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
    async updateEntity(
      e: { partitionKey: string; rowKey: string; n: { value: string } },
      _mode: string,
      { etag }: { etag: string },
    ) {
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
    const results = await Promise.all(
      Array.from({ length: 6 }, () => counters.add('p', 'r', 1, 4)),
    );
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
