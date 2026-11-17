/**
 * Layer 5's item matching, live (stage C2, option A after the C2.4 bake-off): the rover's short and long names,
 * part number withheld, against the 58 goBILDA page titles. Nothing is ever matched by meaning; meaning's first
 * pick is only proposed inside the one question. Needs the local services for the proposals.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { matchItems } from '@/lib/intake/match'
import { embed } from '@/lib/services/client'

const DIR = path.join(process.cwd(), 'tests', 'answers')
const key = JSON.parse(readFileSync(path.join(DIR, 'keys', 'name-matching.json'), 'utf8')) as {
  candidates: Array<{ page: string; title: string }>; parts: Record<string, { short: string; long: string; page: string }>
}
const candidates = key.candidates.map((c) => ({ id: c.page, name: c.title }))
const rows: string[] = ['names | matched by spelling (right / wrong) | asked | proposals right']
afterAll(() => {
  mkdirSync(path.join(DIR, 'out'), { recursive: true })
  writeFileSync(path.join(DIR, 'out', 'matching.md'), rows.join('\n') + '\n')
})

describe('item matching: meaning proposes, never takes', () => {
  it.each(['short', 'long'] as const)('%s names', async (which) => {
    const parts = Object.entries(key.parts)
    const r = await matchItems(parts.map(([sku, p]) => ({ ref: sku, name: p[which] })), candidates, { embed })
    const want = new Map(parts.map(([sku, p]) => [sku, p.page]))
    expect(r.matched.every((m) => m.by === 'spelling')).toBe(true)
    expect(r.matched.length + (r.question?.covers.length ?? 0)).toBe(58)
    const proposals = r.question?.proposals ?? {}
    expect(Object.keys(proposals).sort()).toEqual([...(r.question?.covers ?? [])].sort())
    const spellRight = r.matched.filter((m) => m.id === want.get(m.ref)).length
    const proposedRight = Object.entries(proposals).filter(([ref, p]) => p.value === want.get(ref)).length
    rows.push(`${which} | ${spellRight} / ${r.matched.length - spellRight} | ${r.question?.covers.length ?? 0} | ${proposedRight}`)
  }, 120_000)
})
