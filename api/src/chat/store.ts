import { TableClient, type TableEntityResult } from '@azure/data-tables';

// Counters for the free checks, in Azure Table storage (STORAGE_CONNECTION_STRING).

export interface Counters {
  /** Adds amount to a counter unless that would take it past max. Returns whether it did. */
  add(partition: string, row: string, amount: number, max?: number): Promise<boolean>;
}

const status = (err: unknown) => (err as { statusCode?: number }).statusCode;

/** Read, then write with the ETag; a concurrent write makes it read again. */
export function tableCounters(client: TableClient): Counters {
  return {
    async add(partitionKey, rowKey, amount, max = Infinity) {
      for (let attempt = 0; attempt < 12; attempt++) {
        // The site-wide rows are shared by every request: back off a little, with jitter, after a lost race.
        if (attempt) await new Promise((resolve) => setTimeout(resolve, Math.random() * 20 * attempt));
        let current: TableEntityResult<{ n: number }> | undefined;
        try {
          current = await client.getEntity<{ n: number }>(partitionKey, rowKey);
        } catch (err) {
          if (status(err) !== 404) throw err;
        }
        // A refund never goes below 0, so it can't add headroom (say, to a row the purge removed).
        const n = Math.max(0, (current?.n ?? 0) + amount);
        if (amount > 0 && n > max) return false;
        const entity = { partitionKey, rowKey, n: { value: String(n), type: 'Double' as const } };
        try {
          if (current) await client.updateEntity(entity, 'Replace', { etag: current.etag });
          else await client.createEntity(entity);
          return true;
        } catch (err) {
          if (status(err) !== 409 && status(err) !== 412) throw err;
        }
      }
      throw new Error(`Counter ${partitionKey}/${rowKey} is too busy.`);
    },
  };
}

export function memoryCounters(): Counters & { values: Map<string, number> } {
  const values = new Map<string, number>();
  return {
    values,
    async add(partition, row, amount, max = Infinity) {
      const key = `${partition}/${row}`;
      const n = Math.max(0, (values.get(key) ?? 0) + amount);
      if (amount > 0 && n > max) return false;
      values.set(key, n);
      return true;
    },
  };
}

/** Opens a table and creates it on first use. */
export async function openTable(connectionString: string, name: string): Promise<TableClient> {
  const client = TableClient.fromConnectionString(connectionString, name, { allowInsecureConnection: connectionString.includes('UseDevelopmentStorage') });
  try {
    await client.createTable();
  } catch (err) {
    if (status(err) !== 409) throw err;
  }
  return client;
}

/** Deletes rows last written more than `days` ago. */
export async function purgeOlderThan(client: TableClient, days: number, now = Date.now()): Promise<number> {
  const cutoff = new Date(now - days * 86_400_000).toISOString();
  let deleted = 0;
  const old = client.listEntities({ queryOptions: { filter: `Timestamp lt datetime'${cutoff}'`, select: ['PartitionKey', 'RowKey'] } });
  for await (const e of old) {
    // Another instance's purge may have got there first.
    try {
      await client.deleteEntity(e.partitionKey!, e.rowKey!);
      deleted++;
    } catch (err) {
      if (status(err) !== 404) throw err;
    }
  }
  return deleted;
}
