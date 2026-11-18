/**
 * C2.12 precision check (06): the layout overlap between every pair of seen documents of one kind (the answer sets and
 * held-out batches 1 to 7). No two of them share a template, so none may reach the threshold; the card raises the
 * threshold to the highest such overlap plus 0.1 if that is above 0.6. Writes tests/answers/out/layouts.md.
 *
 *   ./node_modules/.bin/vitest run -c vitest.bakeoff.config.ts tests/bakeoff/layouts.test.ts   (needs ../corpus and serve.py)
 */
import { afterAll, describe, expect, it } from 'vitest'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Expected } from '@/lib/answers/types'
import { intake, layoutOverlap, LAYOUT_THRESHOLD, MemoryAnswers } from '@/lib/intake'

const ROOT = process.cwd()
const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(ROOT, '..', 'corpus')
const seen: Expected[] = readdirSync(path.join(ROOT, 'tests', 'answers', 'expected')).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(path.join(ROOT, 'tests', 'answers', 'expected', f), 'utf8')) as Expected)
  .filter((e) => e.file.path.toLowerCase().endsWith('.pdf') && (e.heldOutBatch ?? 1) <= 7 && !e.pairOf)
const fileOf = (e: Expected) => path.join(e.file.root === 'repo' ? ROOT : CORPUS, e.file.path)
const sigs: Array<{ id: string; kind: string; signature: string[] }> = []
/**
 * Seen files known to share a template (06, C2.12): IBU's EPD template (EPD-TKS-..., EPD-AWU-...), the chemical-check
 * SDS generator (sichdatonline.chemical-check.de), and two SAP GBI case studies (kind unknown: never kept as a layout).
 */
const SAME = [['epd-thyssenkrupp', 'heldout2-epd-wuerth'], ['heldout3-sds-eu-penetrant', 'heldout7-sds-liquimoly-engine-flush-eu'], ['gbi-co-cca-casestudy', 'gbi-pp-casestudy']]
const same = (a: string, b: string) => SAME.some(([x, y]) => (x === a && y === b) || (x === b && y === a))

describe('C2.12 precision: no two seen documents of different layouts are taken as one', () => {
  it.each(seen.map((e) => [e.id, e] as const))('%s', async (_id, e) => {
    const r = await intake(readFileSync(fileOf(e)), path.basename(e.file.path), { company: 'layouts', memory: new MemoryAnswers(), kept: new Set() })
    if (r.signature) sigs.push({ id: e.id, kind: r.kind.value, signature: r.signature })
    expect(r.duplicate).toBe(false)
  }, 300_000)
})

afterAll(() => {
  const pairs: Array<{ a: string; b: string; kind: string; overlap: number }> = []
  for (let i = 0; i < sigs.length; i++) for (let j = i + 1; j < sigs.length; j++) {
    if (sigs[i].kind !== sigs[j].kind) continue
    pairs.push({ a: sigs[i].id, b: sigs[j].id, kind: sigs[i].kind, overlap: layoutOverlap(sigs[i].signature, sigs[j].signature) })
  }
  pairs.sort((x, y) => y.overlap - x.overlap)
  const different = pairs.filter((p) => !same(p.a, p.b))
  const sameKept = pairs.filter((p) => same(p.a, p.b) && p.kind !== 'unknown')
  const top = different[0]?.overlap ?? 0
  const md = ['# C2.12 precision: layout overlap between seen documents of one kind', '',
    `${sigs.length} documents with a signature; ${pairs.length} pairs of one kind. Threshold in the reader: ${LAYOUT_THRESHOLD}. Highest overlap between two different layouts: ${top.toFixed(3)}. Same-layout pairs of kept kinds: ${sameKept.map((p) => `${p.a} / ${p.b} ${p.overlap.toFixed(3)}`).join('; ')}.`, '',
    'a | b | kind | overlap | same layout', '---|---|---|---|---', ...pairs.slice(0, 15).map((p) => [p.a, p.b, p.kind, p.overlap.toFixed(3), same(p.a, p.b) ? 'yes' : 'no'].join(' | ')), '',
    'signature lines: ' + sigs.map((s) => `${s.id} ${s.signature.length}`).join(', ')]
  mkdirSync(path.join(ROOT, 'tests', 'answers', 'out'), { recursive: true })
  writeFileSync(path.join(ROOT, 'tests', 'answers', 'out', 'layouts.md'), md.join('\n') + '\n')
  console.log(md.join('\n'))
  expect(top).toBeLessThan(LAYOUT_THRESHOLD)
  expect(sameKept.length).toBe(2)
  for (const p of sameKept) expect(p.overlap).toBeGreaterThanOrEqual(LAYOUT_THRESHOLD)
})
