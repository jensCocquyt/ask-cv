import type { LanguageModelUsage, SystemModelMessage } from 'ai';

export interface Usage {
  /** All input tokens, cached ones included. */
  input_tokens: number;
  cached_input_tokens: number;
  cache_write_tokens: number;
  output_tokens: number;
}

/** Cached for 5 minutes: faster, cheaper, and cached tokens don't count toward Foundry's tokens-per-minute limit. */
export function cachedSystem(text: string): SystemModelMessage {
  return { role: 'system', content: text, providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } } };
}

export function tokens(usage: LanguageModelUsage): Usage {
  return {
    input_tokens: usage.inputTokens ?? 0,
    cached_input_tokens: usage.inputTokenDetails?.cacheReadTokens ?? 0,
    cache_write_tokens: usage.inputTokenDetails?.cacheWriteTokens ?? 0,
    output_tokens: usage.outputTokens ?? 0,
  };
}

export function addUsage(a: Usage, b: Usage): Usage {
  return {
    input_tokens: a.input_tokens + b.input_tokens,
    cached_input_tokens: a.cached_input_tokens + b.cached_input_tokens,
    cache_write_tokens: a.cache_write_tokens + b.cache_write_tokens,
    output_tokens: a.output_tokens + b.output_tokens,
  };
}

/** The AI SDK retries a 429 or 529 without saying so. */
export function loggedFetch(warn: (message: string, data: Record<string, unknown>) => void, fetchFn: typeof fetch = fetch): typeof fetch {
  return async function (input, init) {
    const started = Date.now();
    const res = await fetchFn(input, init);
    if (!res.ok)
      warn('model call failed', { status: res.status, headers_ms: Date.now() - started, retry_after: res.headers.get('retry-after') });
    return res;
  };
}
