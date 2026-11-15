/**
 * Stage acceptance (tests/acceptance): the walkthrough cases built from cited
 * inputs and checked against numbers worked by hand. Not part of `pnpm test`:
 * the rover and Odoo cases read the corpus beside the repository (../corpus).
 */
import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/acceptance/**/*.test.ts'],
    exclude: ['node_modules', '.next'],
    setupFiles: ['./tests/setup.ts'],
    testTimeout: 60_000,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './'),
    },
  },
});
