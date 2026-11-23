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

function num(env: Env, key: string, fallback: number): number {
  const raw = env[key];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error(`App setting ${key} must be a number, got "${raw}"`);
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
      maxTokens: num(env, 'ANSWER_MAX_TOKENS', 1500),
      maxTokensJobMatch: num(env, 'ANSWER_MAX_TOKENS_JOB_MATCH', 3000),
    },
    gate: {
      enabled: env.GATE_ENABLED !== 'false',
      endpoint: env.DECISION_ENDPOINT?.replace(/\/+$/, '') || undefined,
      apiKey: env.DECISION_API_KEY || undefined,
      deployment: env.DECISION_DEPLOYMENT || 'microsoft-decision-1',
      onTopicMin: num(env, 'GATE_ON_TOPIC_MIN', 0.5),
      followUpMin: num(env, 'GATE_FOLLOW_UP_MIN', 0.5),
      mixedMax: num(env, 'GATE_MIXED_MAX', 0.5),
      abuseMax: num(env, 'GATE_ABUSE_MAX', 0.5),
      manipulationMax: num(env, 'GATE_MANIPULATION_MAX', 0.5),
    },
    limits: {
      messageChars: num(env, 'MAX_MESSAGE_CHARS', 2000),
      pastedChars: num(env, 'MAX_PASTED_CHARS', 12000),
      historyTurns: num(env, 'MAX_HISTORY_TURNS', 3),
      historyChars: num(env, 'MAX_HISTORY_CHARS', 4000),
    },
  };
}
