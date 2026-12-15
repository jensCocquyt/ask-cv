import { describe, expect, it } from 'vitest';
import { readConfig } from '../config';
import { answerCost, failedCost, quota, worstCase } from './limits';
import { memoryCounters } from '../storage/tables';

const config = readConfig({ QUESTIONS_PER_VISIT: '2', QUESTIONS_PER_IP_HOUR: '3', DAILY_BUDGET_USD: '0.01' });
const now = new Date('2026-11-23T19:00:00Z');

describe('quota', () => {
  it('stops a visit at its limit', async () => {
    const counters = memoryCounters();
    const q = quota(counters, config.quota, { visit: 'v1', ipHash: 'ip' }, now);
    expect(await q.admit(1)).toBe('ok');
    expect(await q.admit(1)).toBe('ok');
    expect(await q.admit(1)).toBe('visit');
    // A new visit from the same IP still counts toward the IP's hour.
    expect(await quota(counters, config.quota, { visit: 'v2', ipHash: 'ip' }, now).admit(1)).toBe('ok');
    expect(await quota(counters, config.quota, { visit: 'v3', ipHash: 'ip' }, now).admit(1)).toBe('ip');
  });

  it('turns a burst away as "busy", and lets questions in again the next minute', async () => {
    const counters = memoryCounters();
    const perMinute = readConfig({ QUESTIONS_PER_MINUTE: '2' }).quota;
    for (const visit of ['a', 'b']) expect(await quota(counters, perMinute, { visit }, now).admit(1)).toBe('ok');
    expect(await quota(counters, perMinute, { visit: 'c' }, now).admit(1)).toBe('busy');
    // Nothing was counted for the visit that was turned away.
    expect(counters.values.get('visit/c')).toBe(0);
    expect(await quota(counters, perMinute, { visit: 'c' }, new Date('2026-11-23T19:01:00Z')).admit(1)).toBe('ok');
  });

  it('skips the IP limits without a client IP', async () => {
    const counters = memoryCounters();
    for (const visit of ['a', 'b', 'c', 'd']) expect(await quota(counters, config.quota, { visit }, now).admit(1)).toBe('ok');
  });

  it('counts nothing when a later check fails', async () => {
    const counters = memoryCounters();
    const q = quota(counters, config.quota, { visit: 'v1', ipHash: 'ip' }, now);
    expect(await q.admit(20_000)).toBe('budget');
    expect([...counters.values.values()].every((n) => n === 0)).toBe(true);
  });

  it('gives back what it counted when storage fails partway', async () => {
    const counters = memoryCounters();
    const flaky = {
      add: (p: string, r: string, a: number, m?: number) =>
        p.startsWith('site') && a > 0 ? Promise.reject(new Error('busy')) : counters.add(p, r, a, m),
    };
    await expect(quota(flaky, config.quota, { visit: 'v1', ipHash: 'ip' }, now).admit(1)).rejects.toThrow('busy');
    expect([...counters.values.values()].every((n) => n === 0)).toBe(true);
  });

  it('never touches the shared counters for a visit over its limit', async () => {
    const counters = memoryCounters();
    const q = quota(counters, config.quota, { visit: 'v1' }, now);
    await q.admit(1);
    await q.admit(1);
    const before = new Map(counters.values);
    const adds: string[] = [];
    const watched = { add: (p: string, r: string, a: number, m?: number) => (adds.push(p), counters.add(p, r, a, m)) };
    expect(await quota(watched, config.quota, { visit: 'v1' }, now).admit(1)).toBe('visit');
    expect(adds).toEqual(['visit']);
    expect(counters.values).toEqual(before);
  });

  it('gives back the visit and the other counters when one shared limit is hit', async () => {
    const counters = memoryCounters();
    const q = quota(counters, readConfig({ QUESTIONS_PER_DAY: '1' }).quota, { visit: 'v1', ipHash: 'ip' }, now);
    expect(await q.admit(1)).toBe('ok');
    const after = new Map(counters.values);
    expect(await quota(counters, readConfig({ QUESTIONS_PER_DAY: '1' }).quota, { visit: 'v2', ipHash: 'ip' }, now).admit(1)).toBe('site');
    expect(counters.values.get('visit/v2')).toBe(0);
    expect(counters.values.get(`ip-2026-11-23T19/ip`)).toBe(after.get(`ip-2026-11-23T19/ip`));
  });

  it('reserves the worst case and settles to the real cost', async () => {
    const counters = memoryCounters();
    const q = quota(counters, config.quota, { visit: 'v1', ipHash: 'ip' }, now);
    expect(await q.admit(6000)).toBe('ok');
    expect(await q.admit(6000)).toBe('budget');
    await q.spend(500 - 6000);
    expect(counters.values.get('site-2026-11-23/spend')).toBe(500);
    expect(await q.admit(6000)).toBe('ok');
  });
});

describe('cost', () => {
  it('prices tokens in micro-dollars (Haiku 5.5 by default)', () => {
    expect(answerCost({ input_tokens: 10_000, output_tokens: 1000 }, config.prices)).toBe(1500);
    // Cache reads at a tenth of the input price, writes at 1.25 times.
    expect(answerCost({ input_tokens: 10_000, cached_input_tokens: 8000, cache_write_tokens: 0, output_tokens: 1000 }, config.prices)).toBe(
      780,
    );
    expect(answerCost({ input_tokens: 10_000, cached_input_tokens: 0, cache_write_tokens: 8000, output_tokens: 1000 }, config.prices)).toBe(
      1700,
    );
  });

  it('takes a token per character, the longest history and the full output cap as the worst case, input priced as a cache write', () => {
    const input = 5000 + 1000 + 6 * 2 * 4000 + 2000;
    expect(worstCase('x'.repeat(1000), 5000, config)).toBe(3 * Math.ceil(input * 1.25 * 0.1 + 3000 * 0.5));
  });

  it('books a failed question above what a failed job match with a full job page can cost', () => {
    // Really sent: 20,000 characters is about 5,000 tokens a call, written to the cache, plus a 12,000-character page in two calls.
    const call = answerCost({ input_tokens: 5000, cache_write_tokens: 5000, output_tokens: 3000 }, config.prices);
    const page = answerCost({ input_tokens: 2 * 3000, output_tokens: 0 }, config.prices);
    expect(failedCost(20_000, config)).toBe(8100);
    expect(failedCost(20_000, config)).toBeGreaterThan(3 * call + page);
  });
});
