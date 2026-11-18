/**
 * The answer-set runner (tests/answers): real files scored against readings
 * worked out by hand. Not part of `pnpm test`: it reads the corpus kept beside
 * the repository (../corpus), which CI does not have.
 */
import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/journeys/**/*.test.ts'],
    exclude: ['node_modules', '.next'],
    setupFiles: ['./tests/setup.ts'],
    fileParallelism: false,
    testTimeout: 120_000,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './'),
    },
  },
});
