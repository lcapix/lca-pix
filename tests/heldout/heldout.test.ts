/**
 * Gate 6 (04-intake.md; the C2 card): each held-out batch, its readings written by hand before its single run against
 * a fixed reader (the report names the commit and the sha256 of any uncommitted reader diff). Every file is scored by
 * the C2 exit gate set 2026-11-17 (06: read correctly or asked honestly, no false statement, no silent miss), with
 * 04's gates 1 to 5 ("read correctly") reported beside it as the measure; then the model decision: (b) the rules
 * alone, (c) the rules first and the local model only where the rules are not sure of the kind ("none" allowed).
 * From C2.9 the local model's proposals (narrowed: weights, declaration numbers, dates, validity, standards) are on
 * in the same single run and scored by lib/answers/proposals (every proposal shown counts; one for a value the hand
 * reading does not hold is wrong). A proposal cannot change the reading; one in the values would be a must-never.
 * The asserts check that every file was read and scored, never that it passed: this run measures, it does not tune.
 * Results: tests/answers/out/heldout.md (batch 1) or heldout-batchN.md, with .json beside.
 *
 *   HELDOUT_BATCH=n pnpm test:heldout     (needs ../corpus and ~/lca/lcapix-services/serve.py)
 */
import { afterAll, describe, expect, it } from 'vitest'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import type { Expected, Reading, Score } from '@/lib/answers/types'
import { scoreReading } from '@/lib/answers/score'
import { gateProblems, honestProblems } from '@/lib/answers/gate'
import { readWithIntake, toReading } from '@/lib/answers/intake-reader'
import { answer, intake, MemoryAnswers, type IntakeResult } from '@/lib/intake'
import { choose, UNSURE } from '@/lib/services/client'
import { KINDS_OR_NONE, excerpt, keyOf, optionsOf, recordingChooser } from '../bakeoff/support'
import { proposalRow, proposalSummary, type ProposalCall, type ProposalRow } from '@/lib/answers/proposals'
import { dateOrder } from '@/lib/intake/documents'
import { allRows, readPdfText } from '@/lib/intake/pdf'

const ROOT = process.cwd()
const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(ROOT, '..', 'corpus')
const ANSWERS = path.join(ROOT, 'tests', 'answers')
/** Which batch to run (HELDOUT_BATCH; 1 by default): each batch is run once against a fixed reader. */
const BATCH = Number(process.env.HELDOUT_BATCH ?? 1)
/** Value proposals (C2.8, C2.9) were dropped after batch 6: asked for only with HELDOUT_PROPOSALS=1 (C2.10). */
const PROPOSALS = process.env.HELDOUT_PROPOSALS === '1'
const held: Expected[] = readdirSync(path.join(ANSWERS, 'expected')).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(path.join(ANSWERS, 'expected', f), 'utf8')) as Expected).filter((e) => e.heldOut && (e.heldOutBatch ?? 1) === BATCH)
const BATCHES: Record<number, string[]> = {
  1: ['epd-sherwin-williams', 'gbi-co-cca-casestudy', 'gbi-pp-casestudy', 'gbi-pp-exercises', 'ose-ceb-press'],
  2: ['heldout2-bom-3xosc', 'heldout2-epd-hydro', 'heldout2-epd-itb', 'heldout2-epd-wuerth', 'heldout2-sds-biocircle', 'heldout2-sds-chevron'],
  3: ['heldout3-epd-aliplast', 'heldout3-epd-astm909', 'heldout3-epd-clarkdietrich', 'heldout3-sds-eu-penetrant', 'heldout3-sds-wd40'],
  4: ['heldout4-bom-tillitis-tk1', 'heldout4-epd-epdhub-reisser', 'heldout4-epd-epdnorge', 'heldout4-sds-harvey-us', 'heldout4-sds-tecmaxx-eu'],
  5: ['heldout5-bom-contact-printer', 'heldout5-epd-australasia-galvaspan', 'heldout5-epd-scs-door-frame', 'heldout5-sds-loctite243-eu', 'heldout5-sds-loctite243-us'],
  6: ['heldout6-bom-lg-yeet-keyboard', 'heldout6-epd-aenor-gonvarri', 'heldout6-epd-epddanmark-gsy-beam', 'heldout6-sds-crc-brakleen-us', 'heldout6-sds-sika-sikaseal140-gb'],
  7: ['heldout7-bom-ergos-robot', 'heldout7-epd-cares-ezz-suez', 'heldout7-epd-epditaly-olifer', 'heldout7-sds-liquimoly-engine-flush-eu', 'heldout7-sds-rustoleum-chalked-us'],
  8: ['heldout8-bom-ergos-pcb', 'heldout8-epd-epdireland-partel', 'heldout8-epd-smartepd-cisca', 'heldout8-sds-3m-scotch-us', 'heldout8-sds-weicon-ptfe-eu'],
}
const fileOf = (e: Expected) => path.join(e.file.root === 'repo' ? ROOT : CORPUS, e.file.path)

/** red: the C2 exit gate (06, 2026-11-17: read correctly or asked honestly). strict: 04's gates 1 to 5, the measure of layout work. */
interface Row { id: string; supported?: boolean; reading: Reading; score: Score; red: string[]; strict: string[]; result: IntakeResult; rulesSure: boolean; model: string | null; proposals: ProposalRow[] }
const rows: Row[] = []
/** Files the reader threw on: red, and in the report (batch 4's crash was left out of it). */
const crashed: Array<{ id: string; error: string }> = []
/** The model's pick for each file it was asked about, by file name (C2.7: shown in the question, never taken). */
const picks = new Map<string, string>()
const proposeKind = async (b: Buffer, f: string) => {
  const k = keyOf((await choose('What kind of business file is this?', await excerpt(b, f), optionsOf(KINDS_OR_NONE))).choice)
  picks.set(f, k)
  return k === UNSURE || k === 'none' ? null : k
}

describe('gate 6: the held-out files, read once', () => {
  it(`batch ${BATCH} holds the files it was written for`, () => {
    expect(held.map((e) => e.id).sort()).toEqual(BATCHES[BATCH])
  })
  it.each(held.map((e) => [e.id, e] as const))('%s', async (_id, e) => {
    const buf = readFileSync(fileOf(e))
    let read: Awaited<ReturnType<typeof readWithIntake>>
    const calls = new Map<string, ProposalCall>()
    try {
      read = await readWithIntake(e, buf, path.basename(e.file.path), { company: 'heldout', memory: new MemoryAnswers(), kept: new Set(), proposeKind, ...(PROPOSALS ? { proposeValue: recordingChooser(calls) } : {}) })
    } catch (err) {
      crashed.push({ id: e.id, error: err instanceof Error ? err.message : String(err) })
      throw err
    }
    const { reading, result } = read
    const score = scoreReading(e, reading)
    let model: string | null = null
    if (!result.kind.sure) {
      model = picks.get(path.basename(e.file.path)) ?? keyOf((await choose('What kind of business file is this?', await excerpt(buf, path.basename(e.file.path)), optionsOf(KINDS_OR_NONE))).choice)
    }
    const askedCodes = result.asked.map((q) => q.code)
    // A value that must not appear: one variant's figure put on the item without asking (a silent pick).
    const forbidden = ((e as Expected & { forbidValues?: string[] }).forbidValues ?? []).filter((k) => reading.values[k] !== undefined)
    const untied = result.read.flags.filter((f) => f.code === 'module_totals_do_not_tie').length
    const red = honestProblems(e, score, reading, result.asked, untied, forbidden)
    // Confirm first (C2.11): a held-out file is a layout this company has never confirmed; a document or table read
    // and stated without the person's confirmation is a false statement in waiting, whatever it says.
    const readSomething = Object.keys(result.read.values).length + result.read.lines.length + Object.keys(result.read.totals).length > 0
    if (result.status === 'stated' && readSomething && /^(document|table):/.test(result.layout)) red.push('a new layout stated without confirmation')
    const strict = gateProblems(e, score, reading)
    if (forbidden.length) strict.push(`picked silently: ${forbidden.join(', ')}`)
    if (e.untiedCount !== undefined && untied !== e.untiedCount) strict.push(`untied places flagged ${untied}, want ${e.untiedCount}`)
    // A table asked with confirm_columns: the hand-worked answer must then read it correctly (04's gates).
    if (e.confirmColumns && askedCodes.includes('confirm_columns')) {
      const ctx = { company: 'heldout-confirm', memory: new MemoryAnswers(), kept: new Set<string>() }
      try {
        const first = await intake(buf, path.basename(e.file.path), ctx)
        // A person picks from the columns the question shows: the hand-worked answer is matched to them, ignoring
        // surrounding spaces (batch 6's header has a space after each comma).
        const shownColumns = Object.keys(first.asked.find((q) => q.code === 'confirm_columns')?.proposals ?? {})
        const roles = Object.fromEntries(Object.entries(e.confirmColumns.roles).map(([h, r]) => [shownColumns.find((c) => c.trim() === h.trim()) ?? h, r]))
        answer(ctx, first, { confirm_columns: JSON.stringify({ ...e.confirmColumns, roles }) })
        const second = toReading(await intake(buf, `${path.basename(e.file.path)} (again)`, { ...ctx, kept: new Set() }))
        const after = gateProblems(e, scoreReading(e, second), second).filter((p) => !/^questions|asked/.test(p)).map((p) => `after confirming: ${p}`)
        red.push(...after)
      } catch (err) {
        // Batch 4: the reader threw on the confirmed answer, and the file fell out of the report. Now it is red in it.
        red.push(`after confirming: the reader threw (${err instanceof Error ? err.message : String(err)})`)
      }
    }
    // The model's proposals (C2.9): scored against the hand reading; one in the values is a must-never.
    const order = buf.subarray(0, 4).toString('latin1') === '%PDF' ? dateOrder(allRows(await readPdfText(buf)).map((x) => x.text).join('\n')) : undefined
    const shown = new Set(result.asked.flatMap((q) => Object.keys(q.proposals ?? {})))
    const proposals = (result.read.open ?? []).map((o) => proposalRow(e.id, e, o, calls.get(o.key), shown.has(o.cover), order))
    const leaked = (result.read.open ?? []).filter((o) => calls.get(o.key)?.pick && result.read.values[o.key] !== undefined).map((o) => o.key)
    if (leaked.length) red.push(`must-never: a proposal entered the values (${leaked.join(', ')})`)
    rows.push({ id: e.id, supported: e.supported, reading, score, red, strict, result, rulesSure: result.kind.sure, model, proposals })
    expect(score.id).toBe(e.id)
  }, 300_000)
})

afterAll(() => {
  const want = new Map(held.map((e) => [e.id, e.kind]))
  mkdirSync(path.join(ANSWERS, 'out'), { recursive: true })
  const head = execSync('git rev-parse --short HEAD', { cwd: ROOT }).toString().trim()
  const diff = execSync('git diff HEAD -- lib/intake lib/services lib/model', { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 }).toString()
  const dirty = diff.trim() !== ''
  // The exact reader the batch ran against: the commit, plus its uncommitted diff (saved, and named by its sha256).
  const diffSha = createHash('sha256').update(diff).digest('hex').slice(0, 12)
  if (dirty) writeFileSync(path.join(ANSWERS, 'out', `heldout-batch${BATCH}-reader.diff`), diff)
  const md = [`# Gate 6: held-out batch ${BATCH} (reader at ${head}${dirty ? ` plus uncommitted reader diff sha256 ${diffSha}, saved beside this file` : ''})`, '',
    'C2 exit gate (06, C2.11): a new layout states nothing; every value is proposed with its source or named by a question; a table read correctly once its columns are confirmed. "Read correctly" (04\'s gates 1 to 5) measures the proposals: how much a person corrects.', '',
    'file | layout | status | kind (b) | rules sure | kind (c) | values | questions covered | flags | read correctly | C2 exit gate', '---|---|---|---|---|---|---|---|---|---|---']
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
    md.push([r.id, r.supported === undefined ? '-' : r.supported ? 'supported' : 'new', r.result.status, `${r.reading.kind ?? 'none'}${bOk ? '' : ` (want ${k})`}`, r.rulesSure ? 'yes' : 'no', r.rulesSure ? '= (b)' : `${r.model}${cOk ? '' : ` (want ${k})`}`,
      frac(r.score.valuesRight, r.score.valuesWrong), JSON.stringify(r.reading.questions), r.reading.flags.join(', ') || '-', r.strict.length ? `no: ${r.strict.join('; ')}` : 'yes', r.red.length ? `RED: ${r.red.join('; ')}` : 'pass'].join(' | '))
  }
  for (const c of crashed) md.push([c.id, '-', '-', '-', '-', '-', '-', '-', '-', 'no', `RED: the reader threw (${c.error})`].join(' | '))
  const n = rows.length + crashed.length
  md.push('', `C2 exit gate: ${rows.filter((r) => !r.red.length).length} of ${n} pass. Read correctly: ${rows.filter((r) => !r.strict.length).length} of ${n}.`,
    `Kind: (b) ${bRight} of ${rows.length} right; (c) ${cRight} right, ${cWrong} wrong.`,
    `Model decision (C2 card: (c) only if it beats (b) with no extra wrong): ${cRight > bRight && cWrong === 0 ? 'adopt (c)' : 'keep (b)'}.`)
  const props = rows.flatMap((r) => r.proposals)
  if (PROPOSALS) md.push('', '## Proposals (C2.9, narrowed: weights, declaration numbers, dates, validity, standards)', '',
    'file | value | type | options | pick | hand reading | result', '---|---|---|---|---|---|---',
    ...props.map((p) => [p.id, p.key, p.type, p.options, p.pick ?? '-', p.hand, p.result].join(' | ')), '',
    props.length ? proposalSummary(props).text : 'No open value in this batch.',
    `Model time: ${props.reduce((n, p) => n + p.ms, 0)} ms over ${props.filter((p) => p.ms).length} picks.`)
  mkdirSync(path.join(ANSWERS, 'out'), { recursive: true })
  writeFileSync(path.join(ANSWERS, 'out', BATCH === 1 ? 'heldout.md' : `heldout-batch${BATCH}.md`), md.join('\n') + '\n')
  writeFileSync(path.join(ANSWERS, 'out', BATCH === 1 ? 'heldout.json' : `heldout-batch${BATCH}.json`), JSON.stringify(rows.map((r) => ({
    id: r.id, kind: r.result.kind, values: r.result.read.values, refs: r.result.read.refs, flags: r.result.read.flags, notes: r.result.read.notes,
    asked: r.result.asked, lines: r.result.read.lines.length, score: r.score, red: r.red, strict: r.strict, model: r.model, proposals: r.proposals,
  })).concat(crashed.map((c) => ({ id: c.id, crashed: c.error }) as never)), null, 2) + '\n')
  console.log(md.join('\n'))
})
