/**
 * V1's fix 399caa1, carried to V2 (2026-11-03): Pricing names only what the
 * code does. No screen or job calls Electricity Maps (the sync route under
 * app/api/integrations/electricity is never called); the grid factors are EPA
 * eGRID2023 and Ember. So no tier offers live grid data.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

describe('pricing', () => {
  it('claims no live grid data', () => {
    const page = readFileSync(path.join(process.cwd(), 'app/pricing/page.tsx'), 'utf8')
    expect(page).not.toMatch(/live grid|Electricity Maps/i)
  })
})
