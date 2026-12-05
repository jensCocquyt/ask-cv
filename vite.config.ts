/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { apiCspPlugin } from './build/apiCsp';
import { cvContentPlugin } from './build/cvContent';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ['VITE_', 'SITE_']);
  return {
    plugins: [react(), cvContentPlugin('docs/content.json', env.SITE_URL || undefined), apiCspPlugin(env.VITE_API_URL)],
    // Types and content code shared with the API.
    resolve: { alias: { '@api': fileURLToPath(new URL('./api/src', import.meta.url)) } },
    server: {
      // `npm run dev` alone has no API. Run it on 8080 (`npm --prefix api run serve`, see README) to use /api.
      // Not /api/src: that is this repository's api folder, which the site imports shared code from.
      proxy: { '^/api/(?!src/)': 'http://localhost:8080' },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}', 'build/**/*.test.{ts,tsx}'],
    },
  };
});
