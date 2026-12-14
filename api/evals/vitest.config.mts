import { defineConfig } from 'vitest/config';

// The live test set, run from api/ with `npm run eval`. The offline cases.test.ts runs with `npm test`.
export default defineConfig({
  test: {
    include: ['evals/live.eval.ts'],
    // Long: calls wait for room under Foundry's token limit (see live.eval.ts), and a failed case runs up to three times.
    testTimeout: 900_000,
    maxConcurrency: 8,
  },
});
