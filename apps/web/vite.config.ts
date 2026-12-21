import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    target: 'es2020',
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom'],
          icons: ['lucide-react'],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/v1': 'http://127.0.0.1:8787',
      '/api': 'http://127.0.0.1:8787',
      '/health': 'http://127.0.0.1:8787',
      '/mcp': 'http://127.0.0.1:8787',
      '/a2a': 'http://127.0.0.1:8787',
      '/.well-known': 'http://127.0.0.1:8787',
      '/verify': 'http://127.0.0.1:8787',
      '/r': 'http://127.0.0.1:8787',
    },
  },
});
