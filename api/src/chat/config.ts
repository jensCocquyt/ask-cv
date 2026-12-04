// Every model, endpoint, cap and threshold is an app setting (see the README), so it changes without a deploy.
// Keys stay in the app settings and never reach the browser.

import { MAX_MESSAGE_CHARS } from './copy';

type Env = Record<string, string | undefined>;

/** Reads a number setting, or the default when it is empty. Throws when it is out of range. */
function num(env: Env, key: string, fallback: number, { min = 1, max = Infinity, whole = true } = {}): number {
  const raw = env[key]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!(value >= min && value <= max) || (whole && !Number.isInteger(value))) {
    throw new Error(`App setting ${key} has an invalid value: "${raw}"`);
  }
  return value;
}

export function readConfig(env: Env = process.env) {
  const probability = (key: string, fallback = 0.5) => num(env, key, fallback, { min: 0, max: 1, whole: false });
  const dollars = (key: string, fallback: number) => num(env, key, fallback, { min: 0, whole: false });

  const effort = env.ANSWER_EFFORT || 'medium';
  if (effort !== 'low' && effort !== 'medium' && effort !== 'high') {
    throw new Error(`App setting ANSWER_EFFORT must be low, medium or high, got "${effort}"`);
  }

  return {
    answer: {
      resource: env.ANTHROPIC_FOUNDRY_RESOURCE || undefined,
      baseURL: env.ANTHROPIC_FOUNDRY_BASE_URL || undefined,
      apiKey: env.ANTHROPIC_FOUNDRY_API_KEY || undefined,
      model: env.ANSWER_MODEL || 'claude-haiku-5-5',
      effort: effort as 'low' | 'medium' | 'high',
      // Room for a job match: a pasted vacancy's requirements, each with its evidence.
      maxTokens: num(env, 'ANSWER_MAX_TOKENS', 3000),
    },
    gate: {
      enabled: env.GATE_ENABLED !== 'false',
      endpoint: env.DECISION_ENDPOINT?.replace(/\/+$/, '') || undefined,
      apiKey: env.DECISION_API_KEY || undefined,
      deployment: env.DECISION_DEPLOYMENT || 'Decision-1.1',
      // A message passes when it is on topic or a follow-up, and none of the risks reach their maximum.
      // Set from the live test set (2026-11-29): questions about Jens score 0.26 and up, unrelated ones 0.03 at most,
      // and "Are you Jens?" scores 0.5 for manipulation while real attempts score 0.98 and up.
      onTopicMin: probability('GATE_ON_TOPIC_MIN', 0.15),
      followUpMin: probability('GATE_FOLLOW_UP_MIN'),
      mixedMax: probability('GATE_MIXED_MAX'),
      abuseMax: probability('GATE_ABUSE_MAX'),
      manipulationMax: probability('GATE_MANIPULATION_MAX', 0.8),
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
    /** How long the question log keeps a question. */
    retentionDays: num(env, 'QUESTION_RETENTION_DAYS', 30),
    quota: {
      perVisit: num(env, 'QUESTIONS_PER_VISIT', 30),
      perIpHour: num(env, 'QUESTIONS_PER_IP_HOUR', 40),
      perIpDay: num(env, 'QUESTIONS_PER_IP_DAY', 100),
      /** Site-wide. Foundry allows 50,000 input tokens a minute and a question is about 3,500. */
      perMinute: num(env, 'QUESTIONS_PER_MINUTE', 10),
      perDay: num(env, 'QUESTIONS_PER_DAY', 1000),
      /** Micro-dollars. */
      dailyBudget: Math.round(dollars('DAILY_BUDGET_USD', 0.5) * 1e6),
    },
    // Dollars per million tokens, which is micro-dollars per token. Defaults: Claude Haiku 5.5.
    prices: {
      inputPerMTok: dollars('ANSWER_PRICE_INPUT_PER_MTOK', 0.1),
      outputPerMTok: dollars('ANSWER_PRICE_OUTPUT_PER_MTOK', 0.5),
      /** Micro-dollars per gate call. */
      gateCall: Math.round(dollars('GATE_PRICE_PER_CALL_USD', 0) * 1e6),
    },
  };
}

export type ChatConfig = ReturnType<typeof readConfig>;
