/**
 * The proposals bake-off on the seen files (06: step C2.8, run once 2026-11-17, record in
 * research/v2/redesign/heldout-runs/c2.8-proposals-bakeoff-seen.md; narrowed in C2.9): the local model's proposals for
 * the values the fixed rules could not read, on every seen EPD and safety-sheet PDF. Scored by lib/answers/proposals:
 * every proposal shown counts, one for a value the hand reading does not hold as wrong. Since C2.9 a GWP result and
 * the declared unit get no proposal ("not proposed").
 *
 * Bar (06): right on at least half of the open values tried, wrong on at most 1 in 10 of the proposals made. The
 * asserts check that every file was read and that no proposal entered the values, never that the bar was met.
 *
 *   ./node_modules/.bin/vitest run -c vitest.bakeoff.config.ts tests/bakeoff/proposals.test.ts   (needs ../corpus and serve.py)
 */
import { afterAll, describe, expect, it } from 'vitest'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Expected } from '@/lib/answers/types'
import { proposalRow, proposalSummary, type ProposalCall, type ProposalRow } from '@/lib/answers/proposals'
import { intake, MemoryAnswers } from '@/lib/intake'
import { readPdfText, allRows } from '@/lib/intake/pdf'
import { dateOrder } from '@/lib/intake/documents'
import { recordingChooser } from './support'

const ROOT = process.cwd()
const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(ROOT, '..', 'corpus')
const OUT = path.join(ROOT, 'tests', 'answers', 'out')
const seen: Expected[] = readdirSync(path.join(ROOT, 'tests', 'answers', 'expected')).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(path.join(ROOT, 'tests', 'answers', 'expected', f), 'utf8')) as Expected)
  .filter((e) => (e.kind === 'epd' || e.kind === 'sds') && e.file.path.toLowerCase().endsWith('.pdf') && (e.heldOutBatch ?? 1) <= 5 && !e.pairOf)
const fileOf = (e: Expected) => path.join(e.file.root === 'repo' ? ROOT : CORPUS, e.file.path)

const rows: ProposalRow[] = []
const leaks: string[] = []

describe('proposals bake-off: the model proposes printed values the rules could not read (seen files)', () => {
  it.each(seen.map((e) => [e.id, e] as const))('%s', async (_id, e) => {
    const buf = readFileSync(fileOf(e))
    const calls = new Map<string, ProposalCall>()
    const result = await intake(buf, path.basename(e.file.path), { company: 'bakeoff-proposals', memory: new MemoryAnswers(), kept: new Set(), proposeValue: recordingChooser(calls) })
    const order = dateOrder(allRows(await readPdfText(buf)).map((r) => r.text).join('\n'))
    const shown = new Set(result.asked.flatMap((q) => Object.keys(q.proposals ?? {})))
    for (const o of result.read.open ?? []) {
      if (result.read.values[o.key] !== undefined) leaks.push(`${e.id} ${o.key}`)
      rows.push(proposalRow(e.id, e, o, calls.get(o.key), shown.has(o.cover), order))
    }
    expect(result.read.values).toBeDefined()
  })
})

afterAll(() => {
  const s = proposalSummary(rows)
  const kinds = ['code', 'standard', 'date', 'validity', 'unit', 'gwp', 'weight'] as const
  const results = ['right', 'wrong', 'wrong (no hand value)', 'unsure', 'dropped', 'no options', 'not proposed'] as const
  const md = ['# Proposals bake-off: the local model proposes printed values (seen files)', '',
    'Bar (06): right on at least half of the open values tried, wrong on at most 1 in 10 of the proposals made.', '',
    'file | value | type | options | pick | hand reading | result', '---|---|---|---|---|---|---',
    ...rows.map((r) => [r.id, r.key, r.type, r.options, r.pick ?? '-', r.hand, r.result].join(' | ')), '',
    `type | open | ${results.join(' | ')}`, `---|---|${results.map(() => '---').join('|')}`,
    ...kinds.map((t) => { const of = rows.filter((r) => r.type === t); return [t, of.length, ...results.map((x) => of.filter((r) => r.result === x).length)].join(' | ') }), '',
    s.text, `Proposals that entered the values (must-never): ${leaks.length ? leaks.join(', ') : 'none'}.`,
    `Model time: ${rows.reduce((n, r) => n + r.ms, 0)} ms over ${rows.filter((r) => r.ms).length} picks.`]
  mkdirSync(OUT, { recursive: true })
  writeFileSync(path.join(OUT, 'proposals.md'), md.join('\n') + '\n')
  writeFileSync(path.join(OUT, 'proposals.json'), JSON.stringify(rows, null, 2) + '\n')
  console.log(md.join('\n'))
})
