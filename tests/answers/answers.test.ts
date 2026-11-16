/**
 * The answer-set runner (redesign stage A). Reads every answer-set file with a
 * reader, scores the reading against its hand-worked expectation
 * (tests/answers/expected/*.json) and prints the scores. Run with:
 *
 *   pnpm test:answers                                   score, and compare with the recorded baseline
 *   ANSWERS_UPDATE_BASELINE=1 pnpm test:answers          record the baseline after looking at the scores
 *
 * Reader under test today: V2 as it stands (baseline a), in two modes. Later
 * stages add the new reader here and gate it on 04-intake.md's numbers.
 * Corpus files are read from ../corpus (ANSWERS_CORPUS_DIR to override); they
 * are not in the repository.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Expected, Reading, Score } from '@/lib/answers/types'
import { scoreReading } from '@/lib/answers/score'
import { readWithV2, type V2Mode } from '@/lib/answers/v2-reader'

const ROOT = process.cwd()
const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(ROOT, '..', 'corpus')
const DIR = path.join(ROOT, 'tests', 'answers')
const BASELINE_FILE = path.join(DIR, 'baseline-v2.json')
const UPDATE = process.env.ANSWERS_UPDATE_BASELINE === '1'

const expected: Expected[] = readdirSync(path.join(DIR, 'expected'))
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(path.join(DIR, 'expected', f), 'utf8')))
// Held-out files are never read while building (04-intake.md, gate 6).
const open = expected.filter((e) => !e.heldOut)
const fileOf = (e: Expected) => path.join(e.file.root === 'repo' ? ROOT : CORPUS, e.file.path)
const recorded: Record<string, Record<string, Score>> | null = existsSync(BASELINE_FILE)
  ? JSON.parse(readFileSync(BASELINE_FILE, 'utf8'))
  : null

const MODES: V2Mode[] = ['default', 'kind-picked']
const readings: Record<string, Record<string, Reading>> = {}
const scores: Record<string, Record<string, Score>> = {}

describe('answer-set files', () => {
  it.each(open.map((e) => [e.id, e] as const))('%s is the file its reading was worked from', (_id, e) => {
    expect(createHash('sha256').update(readFileSync(fileOf(e))).digest('hex')).toBe(e.file.sha256)
  })
})

for (const mode of MODES) {
  const reader = `v2-${mode}`
  describe(`baseline (a): ${reader}`, () => {
    it.each(open.map((e) => [e.id, e] as const))(
      '%s scores as recorded',
      async (_id, e) => {
        const reading = await readWithV2(e, readFileSync(fileOf(e)), path.basename(e.file.path), mode)
        const score = scoreReading(e, reading)
        ;(readings[reader] ??= {})[e.id] = reading
        ;(scores[reader] ??= {})[e.id] = score
        if (recorded && !UPDATE) expect(score).toEqual(recorded[reader]?.[e.id])
      },
      120_000,
    )
  })
}

describe('stage A gate: baseline (a) reproduces the 2026-11-10 walkthrough', () => {
  it('the rover parts list gives 0 of 60 lines without a person, taken as a routing', () => {
    const s = scores['v2-default']['rover-parts-list']
    expect(s.kindRight).toBe(false)
    expect(readings['v2-default']['rover-parts-list'].kind).toBe('routing')
    expect(s.linesRead).toBe(0)
  })
  it('the rover parts list still gives 0 of 60 lines when a person picks the parts-list kind', () => {
    expect(scores['v2-kind-picked']['rover-parts-list'].linesRead).toBe(0)
  })
  it('the Digi-Key order is taken in as a parts list, with its order quantities and no question', () => {
    const r = readings['v2-kind-picked']['rover-digikey']
    const s = scores['v2-kind-picked']['rover-digikey']
    expect(r.kind).toBe('bom')
    expect(r.linesRead).toBeGreaterThan(0)
    expect(r.questions.per_order ?? 0).toBe(0)
    expect(s.mustNever).toContain('order_read_as_per_product_without_question')
  })
})

afterAll(() => {
  const rows: string[] = []
  for (const reader of Object.keys(scores)) {
    rows.push(`\n${reader}`)
    rows.push('file | outcome | kind | lines | roles | invented steps | totals | values | questions asked | rows not covered | flags missed | false flags | must-never')
    for (const e of open) {
      const s = scores[reader][e.id]
      if (!s) continue
      const r = readings[reader][e.id]
      const frac = (right: string[], wrong: string[]) => (right.length + wrong.length ? `${right.length}/${right.length + wrong.length}` : '-')
      rows.push(
        [
          e.id,
          s.outcome,
          `${r.kind ?? '?'}${s.kindRight ? '' : ` (want ${e.kind})`}`,
          s.linesExpected == null ? `${s.linesRead}` : `${s.linesRead}/${s.linesExpected}`,
          frac(s.rolesRight, s.rolesWrong),
          s.inventedOperations ? String(s.inventedOperations) : '-',
          frac(s.totalsRight, s.totalsWrong),
          frac(s.valuesRight, s.valuesWrong),
          String(s.asked),
          Object.entries(s.questionsMissed).map(([k, v]) => `${k} ${v}`).join(', ') || '-',
          s.flagsMissed.join(', ') || '-',
          s.falseFlags.join(', ') || '-',
          s.mustNever.join(', ') || '-',
        ].join(' | '),
      )
    }
  }
  const out = path.join(DIR, 'out')
  mkdirSync(out, { recursive: true })
  writeFileSync(path.join(out, 'scores.md'), rows.join('\n') + '\n')
  writeFileSync(path.join(out, 'readings.json'), JSON.stringify(readings, null, 2) + '\n')
  if (UPDATE) writeFileSync(BASELINE_FILE, JSON.stringify(scores, null, 2) + '\n')
  console.log(rows.join('\n'))
})
