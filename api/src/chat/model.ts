import { createAnthropic } from '@ai-sdk/anthropic';
import { APICallError, RetryError, type SystemModelMessage } from 'ai';
import type { ChatConfig } from '../config';
import { foundryToken } from '../identity';

// Haiku on Microsoft Foundry, through the AI SDK's Anthropic provider.

export function foundryProvider(config: ChatConfig['answer'], fetchFn?: typeof fetch) {
  const { apiKey, resource, baseURL } = config;
  if (!(resource || baseURL)) {
    throw new Error(
      'The answer model is not configured: set ANTHROPIC_FOUNDRY_RESOURCE (or _BASE_URL).',
    );
  }

  // Foundry's base URL has no API version; a trailing /v1 is not doubled.
  const url = (baseURL ?? `https://${resource}.services.ai.azure.com/anthropic/`).replace(
    /\/?(v1\/?)?$/,
    '/v1',
  );
  // Without a key: the managed identity, which needs the "Azure AI User" role on the Foundry resource.
  const auth = apiKey ? { apiKey } : { authToken: foundryToken() };

  return createAnthropic({ ...auth, baseURL: url, fetch: fetchFn });
}

/** Cached for 5 minutes: faster, cheaper, and cached tokens don't count toward Foundry's tokens-per-minute limit. */
export function cachedSystem(text: string): SystemModelMessage {
  return {
    role: 'system',
    content: text,
    providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } },
  };
}

// The AI SDK waits out a retry-after of up to 60 s, longer than a visitor will wait.
const MAX_RETRY_WAIT_S = 5;

/** The AI SDK retries a 429 or 529 without saying so. A longer retry-after is dropped, so it retries after its own short backoff. */
export function loggedFetch(
  warn: (message: string, data: Record<string, unknown>) => void,
  fetchFn: typeof fetch = fetch,
): typeof fetch {
  return async function (input, init) {
    const started = Date.now();
    const res = await fetchFn(input, init);
    if (res.ok) return res;
    const retryAfter = res.headers.get('retry-after');
    warn('model call failed', {
      status: res.status,
      headers_ms: Date.now() - started,
      retry_after: retryAfter,
    });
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
  return Number.isNaN(Number(seconds))
    ? Date.parse(seconds) - Date.now() || Infinity
    : Number(seconds) * 1000;
}

/** Foundry's tokens-per-minute limit, after the AI SDK's retry. */
export function isRateLimited(err: unknown): boolean {
  const last = RetryError.isInstance(err) ? err.lastError : err;
  return APICallError.isInstance(last) && last.statusCode === 429;
}
