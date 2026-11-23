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

if (arg === 'purge') {
  const days = Number(process.env.QUESTION_RETENTION_DAYS || 30);
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
  let deleted = 0;
  for await (const e of table.listEntities({ queryOptions: { filter: `Timestamp lt datetime'${cutoff}'`, select: ['PartitionKey', 'RowKey'] } })) {
    await table.deleteEntity(e.partitionKey, e.rowKey);
    deleted++;
  }
  console.log(`Deleted ${deleted} questions older than ${days} days.`);
} else {
  const days = Number(arg || 7);
  const from = new Date(Date.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  const rows = [];
  for await (const e of table.listEntities({ queryOptions: { filter: `PartitionKey ge '${from}'` } })) rows.push(e);
  for (const r of rows) {
    const cost = r.cost >= 0 ? `$${(r.cost / 1e6).toFixed(4)}` : 'cost unknown';
    const gate = r.gateScores ? ` gate ${r.gatePass ? 'pass' : 'block'} ${r.gateScores}` : '';
    console.log(`\n${r.rowKey.slice(0, 19)}  visit ${r.visit.slice(0, 8)}  ${r.tag}${r.limit ? ` (${r.limit})` : ''}  ${cost}${gate}`);
    console.log(`  Q${r.pasted ? ' (pasted)' : ''}: ${r.message}`);
    console.log(`  A: ${r.answer}${r.passages ? `\n  passages: ${r.passages}` : ''}`);
  }
  console.log(`\n${rows.length} questions since ${from}.`);
}
