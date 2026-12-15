import { describe, expect, it } from 'vitest';
import { readConfig } from '../config';
import { answerCost, failedCost, worstCase } from './cost';

const config = readConfig({
  QUESTIONS_PER_VISIT: '2',
  QUESTIONS_PER_IP_HOUR: '3',
  DAILY_BUDGET_USD: '0.01',
});

describe('cost', () => {
  it('prices tokens in micro-dollars (Haiku 5.5 by default)', () => {
    expect(answerCost({ input_tokens: 10_000, output_tokens: 1000 }, config.prices)).toBe(1500);
    // Cache reads at a tenth of the input price, writes at 1.25 times.
    expect(
      answerCost(
        {
          input_tokens: 10_000,
          cached_input_tokens: 8000,
          cache_write_tokens: 0,
          output_tokens: 1000,
        },
        config.prices,
      ),
    ).toBe(780);
    expect(
      answerCost(
        {
          input_tokens: 10_000,
          cached_input_tokens: 0,
          cache_write_tokens: 8000,
          output_tokens: 1000,
        },
        config.prices,
      ),
    ).toBe(1700);
  });

  it('takes a token per character, the longest history and the full output cap as the worst case, input priced as a cache write', () => {
    const input = 5000 + 1000 + 6 * 2 * 4000 + 2000;
    expect(worstCase('x'.repeat(1000), 5000, config)).toBe(
      3 * Math.ceil(input * 1.25 * 0.1 + 3000 * 0.5),
    );
  });

  it('books a failed question above what a failed job match with a full job page can cost', () => {
    // Really sent: 20,000 characters is about 5,000 tokens a call, written to the cache, plus a 12,000-character page in two calls.
    const call = answerCost(
      { input_tokens: 5000, cache_write_tokens: 5000, output_tokens: 3000 },
      config.prices,
    );
    const page = answerCost({ input_tokens: 2 * 3000, output_tokens: 0 }, config.prices);
    expect(failedCost(20_000, config)).toBe(8100);
    expect(failedCost(20_000, config)).toBeGreaterThan(3 * call + page);
  });
});
