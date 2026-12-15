import type { ChatConfig } from '../config';
import type { Usage } from './usage';

// In micro-dollars.

// Anthropic's prompt-cache prices, relative to the input price.
const CACHE_READ = 0.1;
const CACHE_WRITE = 1.25;

export function answerCost(
  usage: Pick<Usage, 'input_tokens' | 'output_tokens'> & Partial<Usage>,
  prices: ChatConfig['prices'],
): number {
  const read = usage.cached_input_tokens ?? 0;
  const written = usage.cache_write_tokens ?? 0;
  const input = usage.input_tokens - read - written + read * CACHE_READ + written * CACHE_WRITE;
  return Math.ceil(input * prices.inputPerMTok + usage.output_tokens * prices.outputPerMTok);
}

/** Room for the output schema and message framing, on top of the text. */
const OVERHEAD_TOKENS = 2000;

/** A token per input character, the longest history and the output cap, for each of a job match's three calls. */
export function worstCase(message: string, systemChars: number, config: ChatConfig): number {
  // The history is read after the limits, so the longest one it can be is reserved.
  const historyChars = config.limits.historyTurns * 2 * config.limits.historyChars;
  const input = systemChars + message.length + historyChars + OVERHEAD_TOKENS;
  // All of it as a cache write, the dearest input.
  return (
    3 *
    answerCost(
      { input_tokens: input, cache_write_tokens: input, output_tokens: config.answer.maxTokens },
      config.prices,
    )
  );
}

/** A failed question's cost is unknown. Less than the reservation, so a run of failures doesn't use up the day's budget. */
export function failedCost(inputChars: number, config: ChatConfig): number {
  return answerCost(
    { input_tokens: 3 * (inputChars + OVERHEAD_TOKENS), output_tokens: config.answer.maxTokens },
    config.prices,
  );
}
