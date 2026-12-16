import { TableClient } from '@azure/data-tables';
import { azureCredential } from '../identity';

export interface Counters {
  /** False when it would pass max. */
  add(partition: string, row: string, amount: number, max?: number): Promise<boolean>;
}

const status = (err: unknown) => (err as { statusCode?: number }).statusCode;

const MAX_ATTEMPTS = 12;

/** Read, then write with the ETag; a concurrent write makes it read again. */
export function tableCounters(client: TableClient): Counters {
  return {
    async add(partitionKey, rowKey, amount, max = Infinity) {
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        if (attempt) await backOff(attempt);
        const current = await readCount(client, partitionKey, rowKey);
        const n = nextCount(current?.n ?? 0, amount, max);
        if (n === undefined) return false;
        if (await writeCount(client, partitionKey, rowKey, n, current?.etag)) return true;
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
      const n = nextCount(values.get(key) ?? 0, amount, max);
      if (n === undefined) return false;
      values.set(key, n);
      return true;
    },
  };
}

/**
 * Undefined when adding would pass max.
 * A refund never goes below 0, so it can't add headroom (say, to a row the purge removed).
 */
function nextCount(current: number, amount: number, max: number): number | undefined {
  const n = Math.max(0, current + amount);
  return amount > 0 && n > max ? undefined : n;
}

/** Site-wide rows are shared: after a lost race, wait a random few ms, longer each time. */
function backOff(attempt: number) {
  return new Promise((resolve) => setTimeout(resolve, Math.random() * 20 * attempt));
}

async function readCount(client: TableClient, partitionKey: string, rowKey: string) {
  try {
    return await client.getEntity<{ n: number }>(partitionKey, rowKey);
  } catch (err) {
    if (status(err) === 404) return undefined;
    throw err;
  }
}

/** False when another write got there first. */
async function writeCount(
  client: TableClient,
  partitionKey: string,
  rowKey: string,
  n: number,
  etag: string | undefined,
): Promise<boolean> {
  const entity = { partitionKey, rowKey, n: { value: String(n), type: 'Double' as const } };
  try {
    if (etag) await client.updateEntity(entity, 'Replace', { etag });
    else await client.createEntity(entity);
    return true;
  } catch (err) {
    if (status(err) === 409 || status(err) === 412) return false;
    throw err;
  }
}

/** Creates the table on first use. */
export async function openTable(storage: string, name: string): Promise<TableClient> {
  const client = storage.startsWith('https://')
    ? new TableClient(storage, name, azureCredential())
    : TableClient.fromConnectionString(storage, name, {
        allowInsecureConnection: storage.includes('UseDevelopmentStorage'),
      });
  try {
    await client.createTable();
  } catch (err) {
    if (status(err) !== 409) throw err;
  }
  return client;
}
