// Every model, endpoint, cap and threshold is an app setting (see the README), so it changes without a deploy.
// Keys stay in the app settings and never reach the browser.

import { z } from 'zod';
import { MAX_MESSAGE_CHARS } from './copy';

type Env = Record<string, string | undefined>;

/** Reads a number setting, or the default when it is empty. Throws when it is out of range. */
function num(env: Env, key: string, fallback: number, { min = 1, max = Infinity, whole = true } = {}): number {
  const raw = env[key]?.trim();
  if (!raw) return fallback;
  const number = z.coerce.number().min(min).max(max);
  const parsed = (whole ? number.int() : number).safeParse(raw);
  if (!parsed.success) throw new Error(`App setting ${key} has an invalid value: "${raw}"`);
  return parsed.data;
}

function effort(env: Env, key: string, fallback: 'low' | 'medium'): 'low' | 'medium' | 'high' {
  const value = env[key] || fallback;
  const parsed = z.enum(['low', 'medium', 'high']).safeParse(value);
  if (!parsed.success) throw new Error(`App setting ${key} must be low, medium or high, got "${value}"`);
  return parsed.data;
}

export function readConfig(env: Env = process.env) {
  const dollars = (key: string, fallback: number) => num(env, key, fallback, { min: 0, whole: false });

  return {
    answer: {
      resource: env.ANTHROPIC_FOUNDRY_RESOURCE || undefined,
      baseURL: env.ANTHROPIC_FOUNDRY_BASE_URL || undefined,
      apiKey: env.ANTHROPIC_FOUNDRY_API_KEY || undefined,
      model: env.ANSWER_MODEL || 'claude-haiku-5-5',
      // Low: answers in about 1.5 s instead of 3 s, same eval score.
      effort: effort(env, 'ANSWER_EFFORT', 'low'),
      /** The step that writes a job match, after check_job_fit ran. */
      jobFitEffort: effort(env, 'ANSWER_EFFORT_JOB_FIT', 'medium'),
      // Room for a job match: a pasted vacancy's requirements, each with its evidence.
      maxTokens: num(env, 'ANSWER_MAX_TOKENS', 3000),
    },
    limits: {
      // Large enough for a vacancy pasted into the question.
      messageChars: num(env, 'MAX_MESSAGE_CHARS', MAX_MESSAGE_CHARS),
      historyTurns: num(env, 'MAX_HISTORY_TURNS', 6, { min: 0 }),
      historyChars: num(env, 'MAX_HISTORY_CHARS', 4000),
    },
    // Free checks. Required once the chat is on; checked when the function starts.
    /** The table endpoint (https://<account>.table.core.windows.net, managed identity), or a connection string. */
    storage: env.STORAGE_ACCOUNT_URL || env.STORAGE_CONNECTION_STRING || undefined,
    /** Signs visit tokens and keys the IP hashes. */
    secret: env.CHAT_SECRET || undefined,
    turnstileSecret: env.TURNSTILE_SECRET_KEY || undefined,
    visitHours: num(env, 'VISIT_HOURS', 12, { max: 48 }), // Counters are kept two days.
    retentionDays: num(env, 'QUESTION_RETENTION_DAYS', 30),
    quota: {
      perVisit: num(env, 'QUESTIONS_PER_VISIT', 30),
      perIpHour: num(env, 'QUESTIONS_PER_IP_HOUR', 40),
      perIpDay: num(env, 'QUESTIONS_PER_IP_DAY', 100),
      /** Site-wide. Foundry allows 50,000 uncached input tokens a minute. The system prompt is cached, so a question sends about 500 and a job match with a full vacancy up to 9,000. */
      perMinute: num(env, 'QUESTIONS_PER_MINUTE', 10),
      perDay: num(env, 'QUESTIONS_PER_DAY', 1000),
      /** Micro-dollars. */
      dailyBudget: Math.round(dollars('DAILY_BUDGET_USD', 0.5) * 1e6),
    },
    // Dollars per million tokens, which is micro-dollars per token. Defaults: Claude Haiku 5.5.
    prices: {
      inputPerMTok: dollars('ANSWER_PRICE_INPUT_PER_MTOK', 0.1),
      outputPerMTok: dollars('ANSWER_PRICE_OUTPUT_PER_MTOK', 0.5),
    },
  };
}

export type ChatConfig = ReturnType<typeof readConfig>;
