import { defineConfig } from 'vitest/config'
import path from 'node:path'

// The expert's exam (docs/testing/v2-sprint/T7.md): run by hand, never part of a suite. EXAM_PLANTS is plants.json from
// scripts/expert/exam/split.py; EXAM_OUT is the folder the lists are written to.
export default defineConfig({
  test: { name: 'the expert exam', environment: 'node', include: ['scripts/expert/exam/run.ts'], testTimeout: 60 * 60_000 },
  resolve: { alias: { '@': path.resolve(__dirname, '.') } },
})
