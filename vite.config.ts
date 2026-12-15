/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { cvContentPlugin } from './build/cvContent';
import { mockApiPlugin } from './build/mockApi';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ['VITE_', 'SITE_']);
  return {
    plugins: [
      react(),
      cvContentPlugin('docs/content.json', env.SITE_URL || undefined, env.VITE_CHAT_ENABLED !== 'false'),
      mode === 'mock' && mockApiPlugin(),
    ],
    resolve: { alias: { '@api': fileURLToPath(new URL('./api/src', import.meta.url)) } },
    server: {
      // The API runs on 8080 (`npm --prefix api run serve`). /api/src is shared code, served by Vite.
      proxy: { '^/api/(?!src/)': 'http://localhost:8080' },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}', 'build/**/*.test.{ts,tsx}'],
    },
  };
});
