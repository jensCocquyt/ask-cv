import type { LanguageModelUsage, SystemModelMessage } from 'ai';

// Shared by the model calls: the cached system prompt and token counts.

export interface Usage {
  /** All input tokens, cached ones included. */
  input_tokens: number;
  /** Input tokens read from the prompt cache. */
  cached_input_tokens: number;
  /** Input tokens written to the prompt cache. */
  cache_write_tokens: number;
  output_tokens: number;
}

/**
 * A system prompt the provider keeps in its prompt cache for 5 minutes. Tools and system prompt are the same for every
 * question, so a later call only sends the question as new input: faster, cheaper, and cached tokens don't count
 * toward Foundry's input-tokens-per-minute limit.
 */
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
