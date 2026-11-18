/**
 * The known-layout part of the C2 exit gate (06, C2.12): pairs of real files of one layout. The seen file is confirmed
 * with its hand reading (what the reader got right is accepted, the rest corrected, so the company keeps the layout
 * and which fields to trust); then the sibling, read by hand before this run and never read by a reader before it, is
 * read once for the same company. It must be taken as the seen file's layout. If it is stated, it passes the gate of
 * 2026-11-17 (no false statement, no silent miss); if held, the new-layout part. The asserts check that every pair was
 * read and scored, never that it passed. Results: tests/answers/out/pairs.md and .json.
 *
 *   ./node_modules/.bin/vitest run -c vitest.heldout.config.ts tests/heldout/pairs.test.ts   (needs ../corpus and serve.py)
 */
import { afterAll, describe, expect, it } from 'vitest'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Expected } from '@/lib/answers/types'
import { scoreReading } from '@/lib/answers/score'
import { honestProblems } from '@/lib/answers/gate'
import { toReading } from '@/lib/answers/intake-reader'
import { confirmReading, fieldOf, intake, layoutOverlap, MemoryAnswers, type IntakeResult } from '@/lib/intake'

const ROOT = process.cwd()
const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(ROOT, '..', 'corpus')
const all: Expected[] = readdirSync(path.join(ROOT, 'tests', 'answers', 'expected')).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(path.join(ROOT, 'tests', 'answers', 'expected', f), 'utf8')) as Expected)
const byId = new Map(all.map((e) => [e.id, e]))
const siblings = all.filter((e) => e.pairOf)
const fileOf = (e: Expected) => path.join(e.file.root === 'repo' ? ROOT : CORPUS, e.file.path)
const same = (a: string | number, b: string | number) =>
  typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 0.005 : String(a).trim() === String(b).trim()

/** The person's corrections to a reading, from the hand reading: a right value is accepted, a wrong or missing one corrected. */
function corrections(e: Expected, r: IntakeResult): Record<string, string | number | null> {
  const out: Record<string, string | number | null> = {}
  const read = r.read.values
  for (const [k, v] of Object.entries(e.values)) {
    if (read[k] !== undefined && same(v, read[k])) continue
    // A variant's figure the reader holds under its own name ("page 12" for "1.00 mm") is accepted.
    if (k.includes(':') && Object.entries(read).some(([rk, rv]) => rk.includes(':') && fieldOf(rk) === fieldOf(k) && same(v, rv))) continue
    out[k] = v
  }
  for (const [rk, rv] of Object.entries(read)) {
    if (rk in e.values) continue
    const figures = [...Object.entries(e.values).filter(([k]) => fieldOf(k) === fieldOf(rk)).map(([, v]) => v), ...(e.otherFigures?.[fieldOf(rk)] ?? [])]
    if (figures.length && !figures.some((f) => same(f, rv))) out[rk] = null
  }
  return out
}

interface Row { id: string; pairOf: string; overlap: number; layoutId?: string; status: string; corrected: string[]; red: string[] }
const rows: Row[] = []

describe('C2 exit gate, known layouts: a sibling of a confirmed layout, read once', () => {
  it.each(siblings.map((e) => [e.id, e] as const))('%s', async (_id, sib) => {
    const seen = byId.get(sib.pairOf!)!
    const ctx = { company: 'pairs', memory: new MemoryAnswers(), kept: new Set<string>() }
    const a = await intake(readFileSync(fileOf(seen)), path.basename(seen.file.path), ctx)
    const fix = corrections(seen, a)
    confirmReading(a, Object.keys(fix).length ? JSON.stringify(fix) : 'confirm', ctx)
    const b = await intake(readFileSync(fileOf(sib)), path.basename(sib.file.path), ctx)
    const reading = toReading(b)
    const forbidden = ((sib as Expected & { forbidValues?: string[] }).forbidValues ?? []).filter((k) => reading.values[k] !== undefined)
    const untied = b.read.flags.filter((f) => f.code === 'module_totals_do_not_tie').length
    const red = honestProblems(sib, scoreReading(sib, reading), reading, b.asked, untied, forbidden)
    if (!b.layoutId) red.push("not taken as its pair's layout")
    rows.push({ id: sib.id, pairOf: seen.id, overlap: layoutOverlap(a.signature ?? [], b.signature ?? []), layoutId: b.layoutId, status: b.status, corrected: Object.keys(fix), red })
    expect(b.duplicate).toBe(false)
  }, 300_000)
})

afterAll(() => {
  const md = ['# C2 exit gate, known layouts: sibling pairs (C2.12)', '',
    'pair | overlap | taken as layout | status | fields corrected on the seen file | gate', '---|---|---|---|---|---',
    ...rows.map((r) => [`${r.pairOf} -> ${r.id}`, r.overlap.toFixed(3), r.layoutId ?? 'no', r.status, r.corrected.join(', ') || '-', r.red.length ? `RED: ${r.red.join('; ')}` : 'pass'].join(' | ')), '',
    `Known-layout part: ${rows.filter((r) => !r.red.length).length} of ${rows.length} pairs pass; ${rows.filter((r) => r.status === 'stated').length} stated, ${rows.filter((r) => r.status === 'held').length} held.`]
  mkdirSync(path.join(ROOT, 'tests', 'answers', 'out'), { recursive: true })
  writeFileSync(path.join(ROOT, 'tests', 'answers', 'out', 'pairs.md'), md.join('\n') + '\n')
  writeFileSync(path.join(ROOT, 'tests', 'answers', 'out', 'pairs.json'), JSON.stringify(rows, null, 2) + '\n')
  console.log(md.join('\n'))
})
