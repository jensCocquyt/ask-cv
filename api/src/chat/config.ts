// Every model, endpoint, cap and threshold is an app setting (see the README), so it changes without a deploy.
// Keys stay in the app settings and never reach the browser.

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
  const probability = (key: string) => num(env, key, 0.5, { min: 0, max: 1, whole: false });

  const effort = env.ANSWER_EFFORT || 'low';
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
      maxTokens: num(env, 'ANSWER_MAX_TOKENS', 1500),
      maxTokensJobMatch: num(env, 'ANSWER_MAX_TOKENS_JOB_MATCH', 3000),
    },
    gate: {
      enabled: env.GATE_ENABLED !== 'false',
      endpoint: env.DECISION_ENDPOINT?.replace(/\/+$/, '') || undefined,
      apiKey: env.DECISION_API_KEY || undefined,
      deployment: env.DECISION_DEPLOYMENT || 'microsoft-decision-1-1',
      // A message passes when it is on topic or a follow-up, and none of the risks reach their maximum.
      onTopicMin: probability('GATE_ON_TOPIC_MIN'),
      followUpMin: probability('GATE_FOLLOW_UP_MIN'),
      mixedMax: probability('GATE_MIXED_MAX'),
      abuseMax: probability('GATE_ABUSE_MAX'),
      manipulationMax: probability('GATE_MANIPULATION_MAX'),
    },
    limits: {
      messageChars: num(env, 'MAX_MESSAGE_CHARS', 2000),
      pastedChars: num(env, 'MAX_PASTED_CHARS', 12000),
      historyTurns: num(env, 'MAX_HISTORY_TURNS', 3, { min: 0 }),
      historyChars: num(env, 'MAX_HISTORY_CHARS', 4000),
    },
  };
}

export type ChatConfig = ReturnType<typeof readConfig>;
