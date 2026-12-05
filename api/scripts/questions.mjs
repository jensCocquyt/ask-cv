// Reads or purges the question log. Needs STORAGE_ACCOUNT_URL (signs in as you, or as the workflow) or STORAGE_CONNECTION_STRING.
//   npm --prefix api run questions            last 7 days, oldest first
//   npm --prefix api run questions -- 30      last 30 days
//   npm --prefix api run questions -- purge   delete questions older than QUESTION_RETENTION_DAYS (30), counters and turns older than 2 days
import { TableClient } from '@azure/data-tables';
import { DefaultAzureCredential } from '@azure/identity';

const url = process.env.STORAGE_ACCOUNT_URL;
const connection = process.env.STORAGE_CONNECTION_STRING;
if (!url && !connection) {
  console.error('Set STORAGE_ACCOUNT_URL or STORAGE_CONNECTION_STRING.');
  process.exit(1);
}
const credential = url ? new DefaultAzureCredential() : undefined;

function open(name) {
  if (url) return new TableClient(url, name, credential);
  return TableClient.fromConnectionString(connection, name, { allowInsecureConnection: connection.includes('UseDevelopmentStorage') });
}

const table = open('questions');
const arg = process.argv[2];

function days(value, fallback) {
  const n = Number(value ?? fallback);
  if (!Number.isInteger(n) || n < 1) {
    console.error(`Not a number of days: "${value}".`);
    process.exit(1);
  }
  return n;
}

async function purge(client, keep) {
  const cutoff = new Date(Date.now() - keep * 86_400_000).toISOString();
  let deleted = 0;
  try {
    for await (const e of client.listEntities({ queryOptions: { filter: `Timestamp lt datetime'${cutoff}'`, select: ['PartitionKey', 'RowKey'] } })) {
      // Another purge may have got there first.
      try {
        await client.deleteEntity(e.partitionKey, e.rowKey);
        deleted++;
      } catch (err) {
        if (err.statusCode !== 404) throw err;
      }
    }
  } catch (err) {
    // The table doesn't exist until the chat first runs.
    if (err.statusCode !== 404) throw err;
  }
  return deleted;
}

if (arg === 'purge') {
  const keep = days(process.env.QUESTION_RETENTION_DAYS || undefined, 30);
  console.log(`Deleted ${await purge(table, keep)} questions older than ${keep} days.`);
  console.log(`Deleted ${await purge(open('counters'), 2)} counters older than 2 days.`);
  console.log(`Deleted ${await purge(open('turns'), 2)} turns older than 2 days.`);
} else {
  const span = days(arg, 7);
  const from = new Date(Date.now() - (span - 1) * 86_400_000).toISOString().slice(0, 10);
  // Visitor text could carry terminal escape sequences.
  const clean = (text) => String(text ?? '').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
  const rows = [];
  for await (const e of table.listEntities({ queryOptions: { filter: `PartitionKey ge '${from}'` } })) rows.push(e);
  for (const r of rows) {
    const cost = r.cost >= 0 ? `$${(r.cost / 1e6).toFixed(4)}` : 'cost unknown';
    const gate = r.gateScores ? ` gate ${r.gatePass ? 'pass' : 'block'} ${r.gateScores}` : '';
    console.log(`\n${r.rowKey.slice(0, 19)}  visit ${r.visit.slice(0, 8)}  ${r.tag}  ${cost}${gate}`);
    console.log(`  Q${r.pasted ? ' (pasted)' : ''}: ${clean(r.message)}`);
    console.log(`  A: ${clean(r.answer)}${r.passages ? `\n  passages: ${clean(r.passages)}` : ''}`);
  }
  console.log(`\n${rows.length} questions since ${from}.`);
}
