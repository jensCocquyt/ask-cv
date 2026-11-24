// Reads or purges the question log (MIL-22). Needs STORAGE_CONNECTION_STRING.
//   npm --prefix api run questions            last 7 days, oldest first
//   npm --prefix api run questions -- 30      last 30 days
//   npm --prefix api run questions -- purge   delete rows older than QUESTION_RETENTION_DAYS (30)
import { TableClient } from '@azure/data-tables';

const connection = process.env.STORAGE_CONNECTION_STRING;
if (!connection) {
  console.error('Set STORAGE_CONNECTION_STRING.');
  process.exit(1);
}
const table = TableClient.fromConnectionString(connection, 'questions', { allowInsecureConnection: connection.includes('UseDevelopmentStorage') });
const arg = process.argv[2];

function days(value, fallback) {
  const n = Number(value ?? fallback);
  if (!Number.isInteger(n) || n < 1) {
    console.error(`Not a number of days: "${value}".`);
    process.exit(1);
  }
  return n;
}

if (arg === 'purge') {
  const keep = days(process.env.QUESTION_RETENTION_DAYS || undefined, 30);
  const cutoff = new Date(Date.now() - keep * 86_400_000).toISOString();
  let deleted = 0;
  for await (const e of table.listEntities({ queryOptions: { filter: `Timestamp lt datetime'${cutoff}'`, select: ['PartitionKey', 'RowKey'] } })) {
    // Another purge (the chat's daily one) may have got there first.
    try {
      await table.deleteEntity(e.partitionKey, e.rowKey);
      deleted++;
    } catch (err) {
      if (err.statusCode !== 404) throw err;
    }
  }
  console.log(`Deleted ${deleted} questions older than ${keep} days.`);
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
    console.log(`\n${r.rowKey.slice(0, 19)}  visit ${r.visit.slice(0, 8)}  ${r.tag}${r.limit ? ` (${r.limit})` : ''}  ${cost}${gate}`);
    console.log(`  Q${r.pasted ? ' (pasted)' : ''}: ${clean(r.message)}`);
    console.log(`  A: ${clean(r.answer)}${r.passages ? `\n  passages: ${clean(r.passages)}` : ''}`);
  }
  console.log(`\n${rows.length} questions since ${from}.`);
}
