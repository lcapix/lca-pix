/**
 * Stage C2.1: the local services answer through the app's client, on real
 * files. Needs `~/lca/lcapix-services/serve.py` running (LCAPIX_SERVICES_URL,
 * default 127.0.0.1:8765): when it is not, this fails and says so, as every
 * reading that needs it must. Not a score of any reader; the bake-offs are C2.4.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { choose, embed, ocrPdf } from '@/lib/services/client'

const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(process.cwd(), '..', 'corpus')
const SCAN = path.join(CORPUS, 'bills', 'hingham-grainger', '3H-Beals-Cove-Road---Grainger-Invoice.pdf')
const ROLES = ['part_number', 'name', 'description', 'quantity', 'unit_price', 'extended_price', 'group', 'group_multiplier', 'url'] as const

describe('local services, live (stage C2.1)', () => {
  it('make a typed choice only from the list', async () => {
    const out = await choose('What role does this spreadsheet column play?',
      'Column header "cost pp "; first values: $24.99, $8.99, $54.99, $7.99, $5.99, $6.59', ROLES)
    expect([...ROLES, 'unsure']).toContain(out.choice)
  }, 180_000)

  it('read the Grainger scan by OCR, with the amount and where it sits on the page', async () => {
    const out = await ocrPdf(readFileSync(SCAN))
    expect(out.page_count).toBe(1)
    const hits = out.pages[0].boxes.filter((b) => b.text.includes('439.55'))
    expect(hits.length).toBeGreaterThan(0)
    for (const h of hits) {
      expect(h.box).toHaveLength(4)
      expect(h.box.every(([x, y]) => x >= 0 && x <= out.pages[0].width && y >= 0 && y <= out.pages[0].height)).toBe(true)
    }
  }, 300_000)

  it('embed two names of one screw closer together than a wheel', async () => {
    const [a, b, c] = await embed(['M4 x 0.7mm socket head screw, 8mm length', 'socket head cap screw M4x8', 'Wasteland Wheel (144mm Diameter, 52mm Width)'])
    const dot = (x: number[], y: number[]) => x.reduce((s, v, i) => s + v * y[i], 0)
    expect(a).toHaveLength(384)
    expect(dot(a, b)).toBeGreaterThan(dot(a, c))
  }, 120_000)
})
