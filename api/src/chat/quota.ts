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
  for (const [, partition, row, amount] of steps) await counters.add(partition, row, -amount).catch(() => false);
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
      for (const [i, [name, partition, row, amount, max]] of steps.entries()) {
        let ok;
        try {
          ok = await counters.add(partition, row, amount, max);
        } catch (err) {
          await refund(counters, steps.slice(0, i));
          throw err;
        }
        if (ok) continue;
        await refund(counters, steps.slice(0, i));
        return name;
      }
      return 'ok';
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
  const historyChars = question.history.reduce((n, t) => n + t.text.length, 0);
  const input = systemChars + question.message.length + historyChars + OVERHEAD_TOKENS;
  const output = question.pasted ? config.answer.maxTokensJobMatch : config.answer.maxTokens;
  return answerCost({ input_tokens: input, output_tokens: output }, config.prices) + config.prices.gateCall;
}
