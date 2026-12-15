import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TableClient } from '@azure/data-tables';
import { readConfig } from '../config';
import { tableHistory } from '../chat/history';
import { openTable, tableCounters } from './tables';
import type { ChatReply } from '../chat/types';

// The table code against real Table storage semantics (ETags, 409, 412, range filters), in the Azurite emulator.
// Runs only when STORAGE_CONNECTION_STRING points at the emulator: `npx -p azurite azurite-table --inMemoryPersistence`, then
// STORAGE_CONNECTION_STRING=UseDevelopmentStorage=true npm --prefix api test. The checks workflow does the same.

const connection = process.env.STORAGE_CONNECTION_STRING ?? '';
const emulator = connection.includes('UseDevelopmentStorage=true');
const run = `${Date.now()}`;

// A broken workflow env would otherwise skip everything below and stay green.
it.runIf(process.env.CI)('has the emulator in CI', () => {
  expect(emulator).toBe(true);
});

describe.skipIf(!emulator)('Table storage (Azurite)', () => {
  let counters: TableClient;
  let turns: TableClient;

  beforeAll(async () => {
    counters = await openTable(connection, `counters${run}`);
    turns = await openTable(connection, `turns${run}`);
  });
  afterAll(async () => {
    await Promise.all([counters.deleteTable(), turns.deleteTable()]);
  });

  it('opens a table that already exists', async () => {
    await expect(openTable(connection, `counters${run}`)).resolves.toBeDefined();
  });

  it('counts every concurrent add once and never passes the maximum', async () => {
    const { add } = tableCounters(counters);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => add('site', 'questions', 1, 3)),
    );
    expect(results.filter(Boolean)).toHaveLength(3);
    expect((await counters.getEntity<{ n: number }>('site', 'questions')).n).toBe(3);
  });

  it('never refunds below zero', async () => {
    const { add } = tableCounters(counters);
    await add('visit', 'v1', 1, 5);
    await add('visit', 'v1', -3);
    expect((await counters.getEntity<{ n: number }>('visit', 'v1')).n).toBe(0);
  });

  it('reads back one conversation of one visit, oldest first', async () => {
    const limits = readConfig({}).limits;
    const reply = (answer: string) =>
      ({ tag: 'from_cv', answer, requirements: [], suggestions: [] }) as ChatReply;
    let tick = 0;
    const clock = () => new Date(Date.UTC(2026, 10, 29, 12, 0, tick++));
    const mine = tableHistory(turns, 'visit-a', limits, clock);
    await mine.add(1, 'First?', reply('One.'));
    await mine.add(1, 'Second?', reply('Two.'));
    // Conversation 10 sorts next to 1, and another visit shares the table.
    await mine.add(10, 'Other conversation?', reply('No.'));
    await tableHistory(turns, 'visit-b', limits, clock).add(1, 'Other visit?', reply('No.'));

    expect(await mine.read(1)).toEqual([
      { role: 'visitor', text: 'First?' },
      { role: 'assistant', text: 'One.' },
      { role: 'visitor', text: 'Second?' },
      { role: 'assistant', text: 'Two.' },
    ]);
    expect(await mine.read(2)).toEqual([]);
  });
});
