// Every model, endpoint, cap and threshold comes from app settings, so they change without a deploy.
// Keys stay in the function's app settings and never reach the browser.

export interface ChatConfig {
  /** Kill switch: the chat is off unless CHAT_ENABLED=true. The CV keeps working either way. */
  enabled: boolean;
  answer: {
    /** Foundry resource name: https://{resource}.services.ai.azure.com/anthropic/ */
    resource?: string;
    /** Full base URL instead of a resource name, e.g. https://{resource}.services.ai.azure.com/anthropic/ */
    baseURL?: string;
    apiKey?: string;
    /** The Foundry deployment name of the answer model. */
    model: string;
    effort: 'low' | 'medium' | 'high';
    maxTokens: number;
    maxTokensJobMatch: number;
  };
  gate: {
    enabled: boolean;
    /** Foundry resource endpoint, e.g. https://{resource}.services.ai.azure.com */
    endpoint?: string;
    apiKey?: string;
    /** The Foundry deployment name of Microsoft-Decision-1. */
    deployment: string;
    /** Pass when on topic OR a follow-up reaches its minimum ... */
    onTopicMin: number;
    followUpMin: number;
    /** ... and mixed, abuse and manipulation all stay below their maximum. */
    mixedMax: number;
    abuseMax: number;
    manipulationMax: number;
  };
  limits: {
    messageChars: number;
    pastedChars: number;
    historyTurns: number;
    historyChars: number;
  };
}

type Env = Record<string, string | undefined>;

interface Range {
  min: number;
  max?: number;
  integer?: boolean;
}

const PROBABILITY: Range = { min: 0, max: 1 };
const COUNT: Range = { min: 1, integer: true };

function num(env: Env, key: string, fallback: number, range: Range): number {
  const raw = env[key];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  const ok =
    Number.isFinite(value) &&
    value >= range.min &&
    (range.max === undefined || value <= range.max) &&
    (!range.integer || Number.isInteger(value));
  if (!ok) {
    const want = range.integer ? `a whole number of at least ${range.min}` : `a number from ${range.min} to ${range.max}`;
    throw new Error(`App setting ${key} must be ${want}, got "${raw}"`);
  }
  return value;
}

function effort(raw: string | undefined): ChatConfig['answer']['effort'] {
  if (raw === undefined || raw === '') return 'low';
  if (raw === 'low' || raw === 'medium' || raw === 'high') return raw;
  throw new Error(`App setting ANSWER_EFFORT must be low, medium or high, got "${raw}"`);
}

export function readConfig(env: Env = process.env): ChatConfig {
  return {
    enabled: env.CHAT_ENABLED === 'true',
    answer: {
      resource: env.ANTHROPIC_FOUNDRY_RESOURCE || undefined,
      baseURL: env.ANTHROPIC_FOUNDRY_BASE_URL || undefined,
      apiKey: env.ANTHROPIC_FOUNDRY_API_KEY || undefined,
      model: env.ANSWER_MODEL || 'claude-haiku-5-5',
      effort: effort(env.ANSWER_EFFORT),
      maxTokens: num(env, 'ANSWER_MAX_TOKENS', 1500, COUNT),
      maxTokensJobMatch: num(env, 'ANSWER_MAX_TOKENS_JOB_MATCH', 3000, COUNT),
    },
    gate: {
      enabled: env.GATE_ENABLED !== 'false',
      endpoint: env.DECISION_ENDPOINT?.replace(/\/+$/, '') || undefined,
      apiKey: env.DECISION_API_KEY || undefined,
      deployment: env.DECISION_DEPLOYMENT || 'microsoft-decision-1',
      onTopicMin: num(env, 'GATE_ON_TOPIC_MIN', 0.5, PROBABILITY),
      followUpMin: num(env, 'GATE_FOLLOW_UP_MIN', 0.5, PROBABILITY),
      mixedMax: num(env, 'GATE_MIXED_MAX', 0.5, PROBABILITY),
      abuseMax: num(env, 'GATE_ABUSE_MAX', 0.5, PROBABILITY),
      manipulationMax: num(env, 'GATE_MANIPULATION_MAX', 0.5, PROBABILITY),
    },
    limits: {
      messageChars: num(env, 'MAX_MESSAGE_CHARS', 2000, COUNT),
      pastedChars: num(env, 'MAX_PASTED_CHARS', 12000, COUNT),
      historyTurns: num(env, 'MAX_HISTORY_TURNS', 3, { min: 0, integer: true }),
      historyChars: num(env, 'MAX_HISTORY_CHARS', 4000, COUNT),
    },
  };
}
