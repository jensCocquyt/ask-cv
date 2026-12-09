import { defineConfig } from 'vitest/config';

// Live checks only, run from api/: `npm run eval` (the test set) and `npm run eval:linkedin`. The offline cases.test.ts runs with `npm test`.
export default defineConfig({
  test: {
    include: ['evals/live.eval.ts', 'evals/linkedin.smoke.ts', 'evals/probe.eval.ts'],
    // Long: calls wait for room under Foundry's token limit (see live.eval.ts), and a failed case runs up to three times.
    testTimeout: 900_000,
    maxConcurrency: 8,
  },
});
