/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { cvContentPlugin } from './build/cvContent';

export default defineConfig({
  plugins: [react(), cvContentPlugin('docs/content.json')],
  // Types and content code shared with the API.
  resolve: { alias: { '@api': fileURLToPath(new URL('./api/src', import.meta.url)) } },
  server: {
    // `npm run dev` alone has no API. Run the Functions host on 7071 (see README) to use /api.
    // Not /api/src: that is this repository's api folder, which the site imports shared code from.
    proxy: { '^/api/(?!src/)': 'http://localhost:7071' },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'build/**/*.test.{ts,tsx}'],
  },
});
