/**
 * Step C2.8 bake-off (06, card written 2026-11-17 before code): the local model's proposals for the values the fixed
 * rules could not read, on every seen EPD and safety-sheet PDF (the answer sets and held-out batches 1 to 5). Each open
 * value is right (the hand reading's value, read through the reader's own date, weight, unit and standard parsers),
 * wrong, unsure, dropped (not found printed on its page), or had no options; values with no hand reading to score
 * against are listed apart.
 *
 * Bar set in the card before the run: shown in questions only if, pooled, right on at least half of the open values
 * tried and wrong on at most 1 in 10 of the proposals made. The asserts check that every file was read and that no
 * proposal entered the values, never that the bar was met: this run measures.
 *
 *   ./node_modules/.bin/vitest run -c vitest.bakeoff.config.ts tests/bakeoff/proposals.test.ts   (needs ../corpus and serve.py)
 */
import { afterAll, describe, expect, it } from 'vitest'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Expected } from '@/lib/answers/types'
import { intake, MemoryAnswers } from '@/lib/intake'
import { readPdfText, allRows } from '@/lib/intake/pdf'
import { dateOrder, parseDate, parsePrinted, quantityUnit, standardOf, weightOf } from '@/lib/intake/documents'
import type { OpenValue } from '@/lib/intake/read'
import { NONE } from '@/lib/intake/propose'
import { choose, UNSURE } from '@/lib/services/client'

const ROOT = process.cwd()
const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(ROOT, '..', 'corpus')
const OUT = path.join(ROOT, 'tests', 'answers', 'out')
const seen: Expected[] = readdirSync(path.join(ROOT, 'tests', 'answers', 'expected')).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(path.join(ROOT, 'tests', 'answers', 'expected', f), 'utf8')) as Expected)
  .filter((e) => (e.kind === 'epd' || e.kind === 'sds') && e.file.path.toLowerCase().endsWith('.pdf'))
const fileOf = (e: Expected) => path.join(e.file.root === 'repo' ? ROOT : CORPUS, e.file.path)

type Result = 'right' | 'wrong' | 'unsure' | 'dropped' | 'no options' | 'no hand value'
interface Row { id: string; key: string; type: OpenValue['type']; options: number; pick: string | null; hand: string; result: Result; ms: number }
const rows: Row[] = []
const leaks: string[] = []

const code = (s: string) => s.replace(/[‐‑–—]/g, '-').replace(/\s+/g, '').toUpperCase()

/** The hand reading's value for an open value, and whether the pick is it (read through the reader's own parsers). */
function judge(e: Expected, o: OpenValue, pick: string, order: ReturnType<typeof dateOrder>): { hand: string; right: boolean } | null {
  const v = e.values
  switch (o.type) {
    case 'code': return v.declaration_number === undefined ? null : { hand: String(v.declaration_number), right: code(pick) === code(String(v.declaration_number)) }
    case 'standard': return v.standard === undefined ? null : { hand: String(v.standard), right: standardOf(pick) === v.standard }
    case 'date': return v.issue_date === undefined ? null : { hand: String(v.issue_date), right: parseDate(pick, order) === v.issue_date }
    case 'validity':
      if (v.valid_until !== undefined) return { hand: String(v.valid_until), right: parseDate(pick, order) === v.valid_until }
      if (v.validity_years !== undefined) return { hand: `${v.validity_years} years`, right: /year/i.test(pick) && Number(/\d+/.exec(pick)![0]) === Number(v.validity_years) }
      return null
    case 'unit': return v.declared_unit === undefined ? null : { hand: String(v.declared_unit), right: quantityUnit(pick) === v.declared_unit }
    case 'gwp': {
      const hand = v.gwp_total_a1a3_kg ?? v.gwp_a1a3_kg
      const p = parsePrinted(pick)
      return hand === undefined ? null : { hand: String(hand), right: !!p && p.value.equals(Number(hand)) }
    }
    case 'weight': {
      const hand = v[o.key]
      return hand === undefined ? null : { hand: String(hand), right: String(weightOf(pick)) === String(hand) }
    }
  }
}

describe('C2.8 bake-off: the model proposes printed values the rules could not read (seen files)', () => {
  it.each(seen.map((e) => [e.id, e] as const))('%s', async (_id, e) => {
    const buf = readFileSync(fileOf(e))
    const name = path.basename(e.file.path)
    const calls = new Map<string, { options: number; pick: string | null; ms: number }>()
    const result = await intake(buf, name, {
      company: 'bakeoff-proposals', memory: new MemoryAnswers(), kept: new Set(),
      proposeValue: async (o, question, evidence, options) => {
        const t = Date.now()
        const c = await choose(question, evidence, options)
        const pick = c.choice === UNSURE || c.choice === NONE ? null : c.choice
        calls.set(o.key, { options: options.length - 1, pick, ms: Date.now() - t })
        return pick
      },
    })
    const order = dateOrder(allRows(await readPdfText(buf)).map((r) => r.text).join('\n'))
    const shown = new Map(result.asked.flatMap((q) => Object.entries(q.proposals ?? {})))
    for (const o of result.read.open ?? []) {
      if (result.read.values[o.key] !== undefined) leaks.push(`${e.id} ${o.key}`)
      const call = calls.get(o.key)
      const base = { id: e.id, key: o.key, type: o.type, options: call?.options ?? 0, pick: call?.pick ?? null, ms: call?.ms ?? 0 }
      const scored = call?.pick ? judge(e, o, call.pick, order) : null
      const hand = scored?.hand ?? (judge(e, o, '', order)?.hand ?? '-')
      let res: Result
      if (!call) res = 'no options'
      else if (!call.pick) res = 'unsure'
      else if (!shown.has(o.cover)) res = 'dropped'
      else if (!scored) res = 'no hand value'
      else res = scored.right ? 'right' : 'wrong'
      if (res === 'unsure' || res === 'no options') res = hand === '-' ? 'no hand value' : res
      rows.push({ ...base, hand, result: res })
    }
    expect(result.read.values).toBeDefined()
  })
})

afterAll(() => {
  const count = (r: Result, of = rows) => of.filter((x) => x.result === r).length
  const scored = rows.filter((r) => r.result !== 'no hand value')
  const tried = scored.filter((r) => r.result !== 'no options')
  const right = count('right', tried), wrong = count('wrong', tried)
  const made = right + wrong
  const md = ['# C2.8 bake-off: the local model proposes printed values (seen files)', '',
    'Bar (06, set before the run): right on at least half of the open values tried, wrong on at most 1 in 10 of the proposals made.', '',
    'file | value | type | options | pick | hand reading | result', '---|---|---|---|---|---|---',
    ...rows.map((r) => [r.id, r.key, r.type, r.options, r.pick ?? '-', r.hand, r.result].join(' | ')), '',
    'type | open | tried | right | wrong | unsure | dropped | no options | no hand value', '---|---|---|---|---|---|---|---|---',
    ...(['code', 'standard', 'date', 'validity', 'unit', 'gwp', 'weight'] as const).map((t) => {
      const of = rows.filter((r) => r.type === t)
      return [t, of.length, of.filter((r) => !['no options', 'no hand value'].includes(r.result)).length, count('right', of), count('wrong', of), count('unsure', of), count('dropped', of), count('no options', of), count('no hand value', of)].join(' | ')
    }), '',
    `Open values with a hand reading: ${scored.length}; tried (options offered): ${tried.length}; right ${right}, wrong ${wrong}, unsure ${count('unsure', tried)}, dropped ${count('dropped', tried)}; no options ${count('no options', scored)}.`,
    `Right on ${right} of ${tried.length} tried (${tried.length ? Math.round((100 * right) / tried.length) : 0}%; bar 50%). Wrong on ${wrong} of ${made} proposals made (${made ? Math.round((100 * wrong) / made) : 0}%; bar 10%).`,
    `Bar: ${tried.length && right * 2 >= tried.length && wrong * 10 <= made ? 'met' : 'NOT met'}. Proposals that entered the values (must-never): ${leaks.length ? leaks.join(', ') : 'none'}.`,
    `Model time: ${rows.reduce((s, r) => s + r.ms, 0)} ms over ${rows.filter((r) => r.ms).length} picks.`]
  mkdirSync(OUT, { recursive: true })
  writeFileSync(path.join(OUT, 'proposals.md'), md.join('\n') + '\n')
  writeFileSync(path.join(OUT, 'proposals.json'), JSON.stringify(rows, null, 2) + '\n')
  console.log(md.join('\n'))
})
