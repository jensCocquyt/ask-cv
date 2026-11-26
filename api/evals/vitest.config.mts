import { defineConfig } from 'vitest/config';

// Live test set only, run from api/. The offline cases.test.ts runs with `npm test`.
export default defineConfig({
  test: {
    include: ['evals/live.eval.ts'],
    // Long: every case waits its turn for the model calls (see GAP_MS in live.eval.ts).
    testTimeout: 900_000,
    maxConcurrency: 4,
  },
});
