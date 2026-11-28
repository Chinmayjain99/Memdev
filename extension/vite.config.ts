import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: resolve(import.meta.dirname, '.'),
  plugins: [react()],
  publicDir: 'public',
  build: {
    outDir: 'dist', emptyOutDir: true, sourcemap: false,
    rollupOptions: {
      input: { popup: resolve(import.meta.dirname, 'popup.html'), background: resolve(import.meta.dirname, 'src/background.ts'), content: resolve(import.meta.dirname, 'src/content.ts') },
      output: { entryFileNames: '[name].js', chunkFileNames: 'chunks/[name].js', assetFileNames: 'assets/[name][extname]' },
    },
  },
  test: { environment: 'jsdom', include: ['src/**/*.test.ts'] },
});
