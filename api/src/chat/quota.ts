import type { Usage } from './calls';
import type { ChatConfig } from './config';
import type { Counters } from './store';

// The free checks that need counters: questions per visit, per IP (hour and day), site-wide per minute and per day,
// and the daily budget. Money is counted in micro-dollars.

export type Admission = 'ok' | 'visit' | 'ip' | 'busy' | 'site' | 'budget';

export interface Quota {
  /** Counts one question and reserves its worst-case cost. Nothing is counted when a check fails. */
  admit(reserve: number): Promise<Admission>;
  /** Corrects the day's spend once the real cost is known. */
  spend(delta: number): Promise<void>;
}

/** One counter to add to, and the limit that turns the question away with `reason`. */
interface Step {
  reason: Admission;
  partition: string;
  row: string;
  amount: number;
  max: number;
}

/** A refund that fails leaves the counter too high, which is the safe side, so it doesn't stop the others. */
async function refund(counters: Counters, steps: Step[]) {
  await Promise.all(steps.map((s) => counters.add(s.partition, s.row, -s.amount).catch(() => false)));
}

/** Adds all steps at once. When one fails or throws, the others are given back. */
async function admitAll(counters: Counters, steps: Step[]): Promise<Admission> {
  const results = await Promise.allSettled(steps.map((s) => counters.add(s.partition, s.row, s.amount, s.max)));
  const counted = steps.filter((_, i) => results[i].status === 'fulfilled' && results[i].value);
  if (counted.length === steps.length) return 'ok';
  await refund(counters, counted);
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) throw failed.reason;
  return steps[results.findIndex((r) => r.status === 'fulfilled' && !r.value)].reason;
}

export function quota(counters: Counters, config: ChatConfig['quota'], visitor: { visit: string; ipHash?: string }, now = new Date()): Quota {
  const day = now.toISOString().slice(0, 10);
  const hour = now.toISOString().slice(0, 13);
  const minute = now.toISOString().slice(0, 16);
  return {
    async admit(reserve) {
      const ip = visitor.ipHash;
      // Without a client IP only the other limits apply, so unknown visitors don't share one bucket.
      const steps: Step[] = [
        { reason: 'visit', partition: 'visit', row: visitor.visit, amount: 1, max: config.perVisit },
        ...(ip
          ? [
              { reason: 'ip', partition: `ip-${hour}`, row: ip, amount: 1, max: config.perIpHour },
              { reason: 'ip', partition: `ip-${day}`, row: ip, amount: 1, max: config.perIpDay },
            ] satisfies Step[]
          : []),
        // Foundry caps input tokens per minute, so a burst is turned away here rather than failing there.
        { reason: 'busy', partition: `site-${minute}`, row: 'questions', amount: 1, max: config.perMinute },
        { reason: 'site', partition: `site-${day}`, row: 'questions', amount: 1, max: config.perDay },
        { reason: 'budget', partition: `site-${day}`, row: 'spend', amount: reserve, max: config.dailyBudget },
      ];
      // The visit first: it's the limit a visitor hits, so a limited visit never touches the shared counters.
      // The rest at once: each is a storage round trip, and in a row they made the chat feel slow.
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

// Anthropic's prompt-cache prices, relative to the input price.
const CACHE_READ = 0.1;
const CACHE_WRITE = 1.25;

/** What one answer call costs, in micro-dollars. */
export function answerCost(usage: Pick<Usage, 'input_tokens' | 'output_tokens'> & Partial<Usage>, prices: ChatConfig['prices']): number {
  const read = usage.cached_input_tokens ?? 0;
  const written = usage.cache_write_tokens ?? 0;
  const input = usage.input_tokens - read - written + read * CACHE_READ + written * CACHE_WRITE;
  return Math.ceil(input * prices.inputPerMTok + usage.output_tokens * prices.outputPerMTok);
}

/** Room for the output schema and message framing, on top of the text. */
const OVERHEAD_TOKENS = 2000;

/**
 * The most a question can cost: a token per character of input, the longest history and the full output cap,
 * for each of the three calls a job match takes (the tool call, the job-fit check and the reply).
 * Every question reserves this, job match or not, since that is only known once the model has answered. The reservation
 * is settled to the real cost when the question ends, so the cost is only refusing early near the daily budget.
 */
export function worstCase(message: string, systemChars: number, config: ChatConfig): number {
  // The history is read after the limits, so the longest one it can be is reserved.
  const historyChars = config.limits.historyTurns * 2 * config.limits.historyChars;
  const input = systemChars + message.length + historyChars + OVERHEAD_TOKENS;
  // All of it as a cache write, the dearest input.
  return 3 * answerCost({ input_tokens: input, cache_write_tokens: input, output_tokens: config.answer.maxTokens }, config.prices);
}

/**
 * What a failed question is booked at: its cost isn't reported, and it is unknown how far it got. The input it
 * really sent, a token per character, for all three calls, and the output cap once. A token is about four
 * characters, so this also covers a fetched job page, the cache-write price and output on more than one call.
 * Less than the reservation, so a run of failures doesn't use up the day's budget.
 */
export function failedCost(inputChars: number, config: ChatConfig): number {
  return answerCost({ input_tokens: 3 * (inputChars + OVERHEAD_TOKENS), output_tokens: config.answer.maxTokens }, config.prices);
}
