import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    // Must run before the React plugin. Test files next to routes are not routes.
    tanstackRouter({
      target: 'react',
      autoCodeSplitting: true,
      routeFileIgnorePattern: '\\.test\\.',
    }),
    react(),
    tailwindcss(),
  ],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // Never inline assets as data: URLs; the CSP allows fonts and images from 'self' only.
  build: { assetsInlineLimit: 0 },
  // ws: true also forwards WebSocket upgrades, which the live views use (/api/live/...).
  server: { port: 5173, proxy: { '/api': { target: 'http://localhost:4000', ws: true } } },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    // The first test in a file also loads its route's modules (React Flow, the editors). Alone
    // that's well under a second, but with every package's tests running at once on a busy
    // machine it passed the 5 s default.
    testTimeout: 15_000,
  },
});
