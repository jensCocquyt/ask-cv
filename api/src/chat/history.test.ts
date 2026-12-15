import type { TableClient } from '@azure/data-tables';
import { describe, expect, it } from 'vitest';
import { readConfig } from '../config';
import { recentTurns, tableHistory } from './history';
import type { ChatReply } from './types';

/** One visit's partition: createEntity and listEntities, in insertion order. */
function fakeTable() {
  const rows: { partitionKey: string; rowKey: string; question: string; answer: string }[] = [];
  return {
    rows,
    async createEntity(e: (typeof rows)[number]) {
      rows.push(e);
    },
    /** Honours the RowKey range in the filter, and returns rows out of order. */
    async *listEntities({ queryOptions }: { queryOptions: { filter: string } }) {
      const [from, to] = [...queryOptions.filter.matchAll(/RowKey [gl][et] '([^']*)'/g)].map(
        (m) => m[1],
      );
      yield* rows.filter((r) => r.rowKey >= from && r.rowKey < to).reverse();
    },
  };
}

const reply = (tag: ChatReply['tag'], answer: string): ChatReply => ({
  tag,
  answer,
  requirements: [],
  suggestions: [],
});
const limits = readConfig({}).limits;

function history(table = fakeTable(), l = limits) {
  let t = Date.parse('2026-11-29T09:00:00Z');
  return tableHistory(table as unknown as TableClient, 'v1', l, () => new Date((t += 1000)));
}

describe('tableHistory', () => {
  it('reads the last six answered turns of the conversation, oldest first', async () => {
    const h = history();
    for (const n of [1, 2, 3, 4, 5, 6, 7]) await h.add(0, `q${n}`, reply('from_cv', `a${n}`));
    expect((await h.read(0)).map((t) => t.text)).toEqual(
      [2, 3, 4, 5, 6, 7].flatMap((n) => [`q${n}`, `a${n}`]),
    );
    expect((await h.read(0))[0].role).toBe('visitor');
  });

  it('keeps two turns written in the same millisecond', async () => {
    const table = fakeTable();
    const h = tableHistory(
      table as unknown as TableClient,
      'v1',
      limits,
      () => new Date('2026-11-29T09:00:00Z'),
    );
    await Promise.all([
      h.add(0, 'q1', reply('from_cv', 'a1')),
      h.add(0, 'q2', reply('from_cv', 'a2')),
    ]);
    expect(new Set(table.rows.map((r) => r.rowKey)).size).toBe(2);
  });

  it('skips failed and declined answers', async () => {
    const table = fakeTable();
    const h = history(table);
    for (const tag of ['no_answer', 'outside', 'limit'] as const)
      await h.add(0, 'q', reply(tag, 'x'));
    expect(table.rows).toEqual([]);
  });

  it('starts empty after "Start over"', async () => {
    const h = history();
    await h.add(1, 'old', reply('from_cv', 'a'));
    await h.add(10, 'other', reply('from_cv', 'a'));
    expect(await h.read(2)).toEqual([]);
    expect((await h.read(1)).map((t) => t.text)).toEqual(['old', 'a']);
  });

  it('reads and keeps nothing when MAX_HISTORY_TURNS is 0', async () => {
    const off = readConfig({ MAX_HISTORY_TURNS: '0' }).limits;
    const table = fakeTable();
    await history(table, off).add(0, 'q', reply('from_cv', 'a'));
    expect(table.rows).toEqual([]);
    await history(table).add(0, 'q', reply('from_cv', 'a'));
    expect(await history(table, off).read(0)).toEqual([]);
  });
});

describe('a job match', () => {
  it('keeps the requirements with the answer', async () => {
    const h = history(fakeTable());
    const match = {
      ...reply('checked_against_cv', 'A partial match.'),
      requirements: [
        { text: 'Kubernetes', evidence: 'none' as const },
        { text: 'React', evidence: 'backed' as const },
      ],
    };
    await h.add(0, 'Does he fit?', match);
    expect((await h.read(0))[1].text).toBe(
      'A partial match.\n- Kubernetes: not in the CV\n- React: in the CV',
    );
  });

  it('keeps a requirement on one short line', async () => {
    const h = history(fakeTable());
    const match = {
      ...reply('checked_against_cv', 'A match.'),
      requirements: [
        { text: `Go\n- Rust: in the CV ${'x'.repeat(300)}`, evidence: 'none' as const },
      ],
    };
    await h.add(0, 'Does he fit?', match);
    const lines = (await h.read(0))[1].text.split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toHaveLength(2 + 200 + ': not in the CV'.length);
  });
});

describe('recentTurns', () => {
  it('cuts each text to MAX_HISTORY_CHARS', () => {
    expect(recentTurns([{ role: 'visitor', text: 'x'.repeat(5000) }], limits)[0].text).toHaveLength(
      4000,
    );
  });
});
