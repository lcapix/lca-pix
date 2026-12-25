/**
 * The forecast's score on public bills (scripts/forecast): not part of any suite. It reads files that
 * scripts/forecast/fetch.sh downloads, whose folder FORECAST_DATA names.
 */
import { defineConfig } from 'vitest/config'
import path from 'path'

export default defineConfig({
  test: { globals: true, environment: 'node', include: ['scripts/forecast/*.score.ts'], testTimeout: 900_000 },
  resolve: { alias: { '@': path.resolve(__dirname, './') } },
})
