/**
 * The bake-offs (tests/bakeoff, stage C2.4): the local model and embeddings against
 * the fixed rules on the answer sets. Not part of `pnpm test`: it reads the corpus
 * (../corpus) and calls the local services, which CI does not have.
 */
import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/bakeoff/**/*.test.ts'],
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
