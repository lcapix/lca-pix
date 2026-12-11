/**
 * The answer-set runner (tests/answers): real files scored against readings
 * worked out by hand. Not part of `pnpm test`: it reads the corpus kept beside
 * the repository (../corpus), which CI does not have.
 */
import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    // Doc 17: the API lane. These walk the routes and the data, no page; the promise checks (tests/promises) read the
    // screens. The folder keeps its name, since other sessions edit it.
    name: 'API lane (tests/journeys)',
    globals: true,
    environment: 'node',
    include: ['tests/journeys/**/*.test.ts'],
    exclude: ['node_modules', '.next'],
    // On the database since plan 08's P1: the database suite's throwaway lcapix_t_* database (baseline and every
    // migration), built once for the run and dropped after it.
    globalSetup: ['./tests/db/support/global-setup.ts'],
    setupFiles: ['./tests/setup.ts', './tests/db/support/worker-env.ts'],
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './'),
    },
  },
});
