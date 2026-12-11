/**
 * Doc 17 T3: unit tests of code no V2 screen reaches (tests/legacy-not-on-v2.json, each file read by hand with its
 * evidence). Out of the per-change and release runs; kept, and run here on demand, until their code is parked.
 */
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';
import { readFileSync } from 'fs';

const legacy: string[] = JSON.parse(readFileSync(path.resolve(__dirname, 'tests/legacy-not-on-v2.json'), 'utf8')).legacy.map((x: { test: string }) => x.test);

export default defineConfig({
  plugins: [react()],
  test: {
    name: 'legacy, not on a V2 screen',
    globals: true,
    environment: 'node',
    setupFiles: ['./tests/setup.ts'],
    include: legacy,
    testTimeout: 10000,
    // @ts-expect-error Vitest 4's types no longer list this key (the file's other keys, read with the legacy list, now
    // get the strict check); the key is kept exactly as it was before doc 17.
    environmentMatchGlobs: [
      ['tests/components/**', 'jsdom'],
      ['tests/app/**', 'jsdom'],
    ],
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './'),
    },
  },
});
