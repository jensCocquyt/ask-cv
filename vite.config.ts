/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { cvContentPlugin } from './build/cvContent';

export default defineConfig({
  plugins: [react(), cvContentPlugin('docs/content.yaml')],
  server: {
    // `npm run dev` alone has no API. Run the Functions host on 7071 (see README) to use /api.
    proxy: { '/api': 'http://localhost:7071' },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'build/**/*.test.{ts,tsx}'],
  },
});
