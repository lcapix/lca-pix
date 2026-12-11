import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';
import { readFileSync } from 'fs';

// Doc 17 T3: tests of code no V2 screen reaches are out of this run, kept and run on demand (pnpm test:legacy).
const legacy: string[] = JSON.parse(readFileSync(path.resolve(__dirname, 'tests/legacy-not-on-v2.json'), 'utf8')).legacy.map((x: { test: string }) => x.test);

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    environment: 'node',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    // tests/db and tests/api-real need a MySQL server: they run under
    // vitest.db.config.ts (pnpm test:db) and vitest.api.config.ts (pnpm test:api).
    // tests/answers and tests/acceptance read the corpus beside the repository:
    // pnpm test:answers and pnpm test:acceptance.
    exclude: ['node_modules', '.next', 'tests/db/**', 'tests/api-real/**', 'tests/answers/**', 'tests/acceptance/**', 'tests/bakeoff/**', 'tests/heldout/**',
      // On the database since plan 08's P1: pnpm test:journeys (vitest.journeys.config.ts) builds the database they need.
      'tests/journeys/**',
      ...legacy],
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
