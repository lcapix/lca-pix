/**
 * Gate 6 (04-intake.md; the C2 card): the held-out files, read once by the reader committed as aeb7693 before
 * their readings were written (first run: tests/answers/out/heldout-first-run.md; the report names the reader). The same gates as C1 and C2; then the model decision again: (b) the rules alone,
 * (c) the rules first and the local model only where the rules are not sure of the kind ("none" allowed).
 * The asserts check that every file was read and scored, never that it passed: this run measures, it does not tune.
 * Results: tests/answers/out/heldout.md and heldout.json.
 *
 *   pnpm test:heldout     (needs ../corpus and ~/lca/lcapix-services/serve.py)
 */
import { afterAll, describe, expect, it } from 'vitest'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'
import type { Expected, Reading, Score } from '@/lib/answers/types'
import { scoreReading } from '@/lib/answers/score'
import { gateProblems } from '@/lib/answers/gate'
import { readWithIntake } from '@/lib/answers/intake-reader'
import { MemoryAnswers, type IntakeResult } from '@/lib/intake'
import { choose, UNSURE } from '@/lib/services/client'
import { KINDS_OR_NONE, excerpt, keyOf, optionsOf } from '../bakeoff/support'

const ROOT = process.cwd()
const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(ROOT, '..', 'corpus')
const ANSWERS = path.join(ROOT, 'tests', 'answers')
/** Which batch to run (HELDOUT_BATCH; 1 by default): each batch is run once against a fixed reader. */
const BATCH = Number(process.env.HELDOUT_BATCH ?? 1)
const held: Expected[] = readdirSync(path.join(ANSWERS, 'expected')).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(path.join(ANSWERS, 'expected', f), 'utf8')) as Expected).filter((e) => e.heldOut && (e.heldOutBatch ?? 1) === BATCH)
const BATCHES: Record<number, string[]> = {
  1: ['epd-sherwin-williams', 'gbi-co-cca-casestudy', 'gbi-pp-casestudy', 'gbi-pp-exercises', 'ose-ceb-press'],
  2: ['heldout2-bom-3xosc', 'heldout2-epd-hydro', 'heldout2-epd-itb', 'heldout2-epd-wuerth', 'heldout2-sds-biocircle', 'heldout2-sds-chevron'],
}
const fileOf = (e: Expected) => path.join(e.file.root === 'repo' ? ROOT : CORPUS, e.file.path)

interface Row { id: string; reading: Reading; score: Score; red: string[]; result: IntakeResult; rulesSure: boolean; model: string | null }
const rows: Row[] = []

describe('gate 6: the held-out files, read once', () => {
  it(`batch ${BATCH} holds the files it was written for`, () => {
    expect(held.map((e) => e.id).sort()).toEqual(BATCHES[BATCH])
  })
  it.each(held.map((e) => [e.id, e] as const))('%s', async (_id, e) => {
    const buf = readFileSync(fileOf(e))
    const { reading, result } = await readWithIntake(e, buf, path.basename(e.file.path), { company: 'heldout', memory: new MemoryAnswers(), kept: new Set() })
    const score = scoreReading(e, reading)
    let model: string | null = null
    if (!result.kind.sure) {
      const out = await choose('What kind of business file is this?', await excerpt(buf, path.basename(e.file.path)), optionsOf(KINDS_OR_NONE))
      model = keyOf(out.choice)
    }
    const red = gateProblems(e, score, reading)
    // Every place the document does not tie is flagged, not only one of them.
    const untied = result.read.flags.filter((f) => f.code === 'module_totals_do_not_tie').length
    if (e.untiedCount !== undefined && untied !== e.untiedCount) red.push(`untied places flagged ${untied}, want ${e.untiedCount}`)
    rows.push({ id: e.id, reading, score, red, result, rulesSure: result.kind.sure, model })
    expect(score.id).toBe(e.id)
  }, 300_000)
})

afterAll(() => {
  const want = new Map(held.map((e) => [e.id, e.kind]))
  const head = execSync('git rev-parse --short HEAD', { cwd: ROOT }).toString().trim()
  const dirty = execSync('git status --porcelain -- lib/intake lib/services lib/model', { cwd: ROOT }).toString().trim() !== ''
  const md = [`# Gate 6: held-out batch ${BATCH} (reader at ${head}${dirty ? ' plus uncommitted reader changes' : ''})`, '', 'file | kind (b) | rules sure | kind (c) | values | questions covered | flags | gate (b)', '---|---|---|---|---|---|---|---']
  let bRight = 0, cRight = 0, cWrong = 0
  for (const r of rows) {
    const k = want.get(r.id)!
    const bOk = r.score.kindRight
    const cKind = r.rulesSure ? r.reading.kind : r.model === UNSURE ? null : r.model
    const cOk = cKind === k || (k === 'none' && (cKind === null || cKind === 'none'))
    if (bOk) bRight++
    if (cOk) cRight++
    else if (cKind !== null) cWrong++
    const frac = (a: string[], b: string[]) => (a.length + b.length ? `${a.length}/${a.length + b.length}` : '-')
    md.push([r.id, `${r.reading.kind ?? 'none'}${bOk ? '' : ` (want ${k})`}`, r.rulesSure ? 'yes' : 'no', r.rulesSure ? '= (b)' : `${r.model}${cOk ? '' : ` (want ${k})`}`,
      frac(r.score.valuesRight, r.score.valuesWrong), JSON.stringify(r.reading.questions), r.reading.flags.join(', ') || '-', r.red.length ? `RED: ${r.red.join('; ')}` : 'pass'].join(' | '))
  }
  md.push('', `Kind: (b) ${bRight} of ${rows.length} right; (c) ${cRight} right, ${cWrong} wrong.`,
    `Model decision (C2 card: (c) only if it beats (b) with no extra wrong): ${cRight > bRight && cWrong === 0 ? 'adopt (c)' : 'keep (b)'}.`)
  mkdirSync(path.join(ANSWERS, 'out'), { recursive: true })
  writeFileSync(path.join(ANSWERS, 'out', BATCH === 1 ? 'heldout.md' : `heldout-batch${BATCH}.md`), md.join('\n') + '\n')
  writeFileSync(path.join(ANSWERS, 'out', BATCH === 1 ? 'heldout.json' : `heldout-batch${BATCH}.json`), JSON.stringify(rows.map((r) => ({
    id: r.id, kind: r.result.kind, values: r.result.read.values, refs: r.result.read.refs, flags: r.result.read.flags, notes: r.result.read.notes,
    asked: r.result.asked, lines: r.result.read.lines.length, score: r.score, red: r.red, model: r.model,
  })), null, 2) + '\n')
  console.log(md.join('\n'))
})
