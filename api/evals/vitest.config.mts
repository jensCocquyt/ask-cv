import { defineConfig } from 'vitest/config';

// Live test set only, run from api/. The offline cases.test.ts runs with `npm test`.
export default defineConfig({
  test: {
    include: ['evals/live.eval.ts'],
    testTimeout: 120_000,
    maxConcurrency: 4,
  },
});
