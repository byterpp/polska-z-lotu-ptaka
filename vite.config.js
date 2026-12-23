import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: { port: 8781 },
  worker: { format: 'es' },
  build: { chunkSizeWarningLimit: 1200, target: 'es2022' },
});
