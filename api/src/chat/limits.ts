import type { ChatConfig } from '../config';
import type { Counters } from '../storage/tables';

// Per visit, per IP and site-wide counters in Table Storage. Money is counted in micro-dollars.

export type Admission = 'ok' | 'visit' | 'ip' | 'busy' | 'site' | 'budget';

export interface Limits {
  /** Reserves the worst-case cost. Nothing is counted when a check fails. */
  admit(reserve: number): Promise<Admission>;
  spend(delta: number): Promise<void>;
}

interface Step {
  reason: Admission;
  partition: string;
  row: string;
  amount: number;
  max: number;
}

/** A failed refund leaves the counter too high, the safe side. */
async function refund(counters: Counters, steps: Step[]) {
  await Promise.all(
    steps.map((s) => counters.add(s.partition, s.row, -s.amount).catch(() => false)),
  );
}

/** When one step fails, the others are given back. */
async function admitAll(counters: Counters, steps: Step[]): Promise<Admission> {
  const results = await Promise.allSettled(
    steps.map((s) => counters.add(s.partition, s.row, s.amount, s.max)),
  );
  const counted = steps.filter((_, i) => results[i].status === 'fulfilled' && results[i].value);
  if (counted.length === steps.length) return 'ok';
  await refund(counters, counted);
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) throw failed.reason;
  return steps[results.findIndex((r) => r.status === 'fulfilled' && !r.value)].reason;
}

export function limitsFor(
  counters: Counters,
  config: ChatConfig['quota'],
  visitor: { visit: string; ipHash?: string },
  now = new Date(),
): Limits {
  const day = now.toISOString().slice(0, 10);
  const hour = now.toISOString().slice(0, 13);
  const minute = now.toISOString().slice(0, 16);
  return {
    async admit(reserve) {
      const ip = visitor.ipHash;
      // Without a client IP only the other limits apply, so unknown visitors don't share one bucket.
      const steps: Step[] = [
        {
          reason: 'visit',
          partition: 'visit',
          row: visitor.visit,
          amount: 1,
          max: config.perVisit,
        },
        ...(ip
          ? ([
              { reason: 'ip', partition: `ip-${hour}`, row: ip, amount: 1, max: config.perIpHour },
              { reason: 'ip', partition: `ip-${day}`, row: ip, amount: 1, max: config.perIpDay },
            ] satisfies Step[])
          : []),
        // Foundry caps input tokens per minute, so a burst is turned away here rather than failing there.
        {
          reason: 'busy',
          partition: `site-${minute}`,
          row: 'questions',
          amount: 1,
          max: config.perMinute,
        },
        {
          reason: 'site',
          partition: `site-${day}`,
          row: 'questions',
          amount: 1,
          max: config.perDay,
        },
        {
          reason: 'budget',
          partition: `site-${day}`,
          row: 'spend',
          amount: reserve,
          max: config.dailyBudget,
        },
      ];
      // The visit first, so a limited visit never touches the shared counters. The rest at once, for speed.
      const [first, ...rest] = steps;
      const visitResult = await admitAll(counters, [first]);
      if (visitResult !== 'ok') return visitResult;
      const restResult = await admitAll(counters, rest).catch(async (err) => {
        await refund(counters, [first]);
        throw err;
      });
      if (restResult !== 'ok') await refund(counters, [first]);
      return restResult;
    },
    async spend(delta) {
      if (delta) await counters.add(`site-${day}`, 'spend', delta);
    },
  };
}
