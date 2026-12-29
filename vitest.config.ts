import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  test: {
    setupFiles: ['apps/worker/src/__tests__/vitest.setup.ts'],
  },
  resolve: {
    alias: {
      'cloudflare:workers': path.resolve(
        __dirname,
        'apps/worker/src/__tests__/cloudflareWorkersShim.ts'
      ),
      '@noble/curves': path.resolve(__dirname, 'apps/worker/node_modules/@noble/curves'),
    },
  },
});
