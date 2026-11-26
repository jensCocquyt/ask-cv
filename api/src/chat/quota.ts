import type { Usage } from './answer';
import type { ChatConfig } from './config';
import type { Counters } from './store';
import type { Question } from './types';

// The free checks that need counters: questions per visit, per IP (hour and day), per day site-wide,
// and the daily budget. Money is counted in micro-dollars.

export type Admission = 'ok' | 'visit' | 'ip' | 'site' | 'budget';

export interface Quota {
  /** Counts one question and reserves its worst-case cost. Nothing is counted when a check fails. */
  admit(reserve: number): Promise<Admission>;
  /** Corrects the day's spend once the real cost is known. */
  spend(delta: number): Promise<void>;
}

type Step = [Admission, string, string, number, number];

/** A refund that fails leaves the counter too high, which is the safe side, so it doesn't stop the others. */
async function refund(counters: Counters, steps: Step[]) {
  await Promise.all(steps.map(([, partition, row, amount]) => counters.add(partition, row, -amount).catch(() => false)));
}

/** Adds all steps at once. When one fails or throws, the others are given back. */
async function admitAll(counters: Counters, steps: Step[]): Promise<Admission> {
  const results = await Promise.allSettled(steps.map(([, partition, row, amount, max]) => counters.add(partition, row, amount, max)));
  const counted = steps.filter((_, i) => results[i].status === 'fulfilled' && (results[i] as PromiseFulfilledResult<boolean>).value);
  if (counted.length === steps.length) return 'ok';
  await refund(counters, counted);
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) throw (failed as PromiseRejectedResult).reason;
  return steps[results.findIndex((r) => r.status === 'fulfilled' && !r.value)][0];
}

export function quota(counters: Counters, config: ChatConfig['quota'], visitor: { visit: string; ipHash?: string }, now = new Date()): Quota {
  const day = now.toISOString().slice(0, 10);
  const hour = now.toISOString().slice(0, 13);
  return {
    async admit(reserve) {
      const ip = visitor.ipHash;
      // Without a client IP only the other limits apply, so unknown visitors don't share one bucket.
      const steps: Step[] = [
        ['visit', 'visit', visitor.visit, 1, config.perVisit],
        ...(ip ? ([['ip', `ip-${hour}`, ip, 1, config.perIpHour], ['ip', `ip-${day}`, ip, 1, config.perIpDay]] as Step[]) : []),
        ['site', `site-${day}`, 'questions', 1, config.perDay],
        ['budget', `site-${day}`, 'spend', reserve, config.dailyBudget],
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

/** What one answer call costs, in micro-dollars. */
export function answerCost(usage: Usage, prices: ChatConfig['prices']): number {
  return Math.ceil(usage.input_tokens * prices.inputPerMTok + usage.output_tokens * prices.outputPerMTok);
}

/** Room for the output schema and message framing, on top of the text. */
const OVERHEAD_TOKENS = 2000;

/** The most a question can cost: a token per character of input, the full output cap, and the gate. */
export function worstCase(question: Question, systemChars: number, config: ChatConfig): number {
  return answerCost({ input_tokens: inputTokens(question, systemChars), output_tokens: config.answer.maxTokens }, config.prices) + config.prices.gateCall;
}

/** Output tokens an answer call can produce before the gate's verdict aborts it (the gate answers in well under a second). */
const ABORTED_OUTPUT_TOKENS = 300;

/** What a question costs when the gate blocks it and the answer call is aborted: the full input, a little output. */
export function abortedCost(question: Question, systemChars: number, config: ChatConfig): number {
  return answerCost({ input_tokens: inputTokens(question, systemChars), output_tokens: ABORTED_OUTPUT_TOKENS }, config.prices) + config.prices.gateCall;
}

function inputTokens(question: Question, systemChars: number) {
  const historyChars = question.history.reduce((n, t) => n + t.text.length, 0);
  return systemChars + question.message.length + historyChars + OVERHEAD_TOKENS;
}
