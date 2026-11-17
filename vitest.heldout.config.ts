/**
 * The held-out run (tests/heldout, gate 6): files never read while the readers were
 * built, read once. Not part of `pnpm test`: it reads the corpus
 * (../corpus) and calls the local services, which CI does not have.
 */
import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/heldout/**/*.test.ts'],
    exclude: ['node_modules', '.next'],
    setupFiles: ['./tests/setup.ts'],
    fileParallelism: false,
    testTimeout: 900_000,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './'),
    },
  },
});
