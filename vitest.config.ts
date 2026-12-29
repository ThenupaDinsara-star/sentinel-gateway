import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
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
