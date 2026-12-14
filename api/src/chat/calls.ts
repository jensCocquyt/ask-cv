import { APICallError, RetryError, type LanguageModelUsage, type SystemModelMessage } from 'ai';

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

// The AI SDK waits out a retry-after of up to 60 s, longer than a visitor will wait.
const MAX_RETRY_WAIT_S = 5;

/** The AI SDK retries a 429 or 529 without saying so. A longer retry-after is dropped, so it retries after its own short backoff. */
export function loggedFetch(warn: (message: string, data: Record<string, unknown>) => void, fetchFn: typeof fetch = fetch): typeof fetch {
  return async function (input, init) {
    const started = Date.now();
    const res = await fetchFn(input, init);
    if (res.ok) return res;
    const retryAfter = res.headers.get('retry-after');
    warn('model call failed', { status: res.status, headers_ms: Date.now() - started, retry_after: retryAfter });
    if (retryWaitMs(res.headers) <= MAX_RETRY_WAIT_S * 1000) return res;
    const headers = new Headers(res.headers);
    headers.delete('retry-after');
    headers.delete('retry-after-ms');
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  };
}

/** As the AI SDK reads it; a header it can't read counts as long. */
function retryWaitMs(headers: Headers): number {
  const ms = headers.get('retry-after-ms');
  const seconds = headers.get('retry-after');
  if (ms !== null) return Number(ms) || Infinity;
  if (seconds === null) return 0;
  return Number.isNaN(Number(seconds)) ? Date.parse(seconds) - Date.now() || Infinity : Number(seconds) * 1000;
}

/** Foundry's tokens-per-minute limit, after the AI SDK's retry. */
export function isRateLimited(err: unknown): boolean {
  const last = RetryError.isInstance(err) ? err.lastError : err;
  return APICallError.isInstance(last) && last.statusCode === 429;
}
