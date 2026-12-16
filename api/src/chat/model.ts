import { createAnthropic } from '@ai-sdk/anthropic';
import { APICallError, RetryError, type SystemModelMessage } from 'ai';
import type { ChatConfig } from '../config';
import { foundryToken } from '../identity';
import { jsonLog } from '../log';

/** `config.model` on Microsoft Foundry, through the AI SDK's Anthropic provider. */
export function foundryModel(config: ChatConfig['answer'], fetchFn?: typeof fetch) {
  const { apiKey, resource, baseURL, model } = config;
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

  const anthropic = createAnthropic({ ...auth, baseURL: url, fetch: fetchFn });
  return anthropic(model);
}

/** Cached for 5 minutes: faster, cheaper, and cached tokens don't count toward Foundry's tokens-per-minute limit. */
export function cachedSystem(text: string): SystemModelMessage {
  return {
    role: 'system',
    content: text,
    providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } },
  };
}

const MAX_RETRY_WAIT_MS = 5000;

/**
 * The AI SDK retries a 429 or 529 without logging it, and waits out a retry-after of up to 60 s.
 * This fetch logs each failed call and drops a retry-after over 5 s, so the SDK falls back to its own short backoff.
 * The AI SDK has no option for either.
 */
export function logAndShortenRetries(fetchFn: typeof fetch): typeof fetch {
  return async function (input, init) {
    const started = Date.now();
    const res = await fetchFn(input, init);
    if (res.ok) return res;

    jsonLog.warn('model call failed', {
      status: res.status,
      headers_ms: Date.now() - started,
      retry_after: res.headers.get('retry-after'),
    });
    if (retryWaitMs(res.headers) <= MAX_RETRY_WAIT_MS) return res;

    const headers = new Headers(res.headers);
    headers.delete('retry-after');
    headers.delete('retry-after-ms');
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  };
}

/** Read as the AI SDK reads it; a value it can't read counts as too long. */
function retryWaitMs(headers: Headers): number {
  const ms = headers.get('retry-after-ms');
  if (ms !== null) return Number(ms) || Infinity;

  const retryAfter = headers.get('retry-after');
  if (retryAfter === null) return 0;
  const seconds = Number(retryAfter);
  if (!Number.isNaN(seconds)) return seconds * 1000;
  return Date.parse(retryAfter) - Date.now() || Infinity;
}

/** Foundry's tokens-per-minute limit, after the AI SDK's retry. */
export function isRateLimited(err: unknown): boolean {
  const last = RetryError.isInstance(err) ? err.lastError : err;
  return APICallError.isInstance(last) && last.statusCode === 429;
}
