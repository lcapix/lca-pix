/**
 * The base agent graded against discovery's answer set (research/v2/redesign/answer-sets/agent-tiers.md), read here
 * at run time: this file writes no expectation of its own. Case 1, the Odoo workbook; case 2, ITAC TT0355 and GT1003's
 * annual records. Each is read by the real local intake.
 *
 * Each run calls the Anthropic API and spends credit, so it runs only when asked (AGENT_GRADE_CASE picks odoo, TT0355
 * or GT1003; the output file is written per case):
 *   AGENT_GRADE=1 AGENT_GRADE_CASE=odoo AGENT_GRADE_RUNS=1 AGENT_GRADE_OUT=<file.json> node --env-file=.env.agent.local \
 *     node_modules/vitest/vitest.mjs run -c vitest.answers.config.ts tests/answers/agent-tiers.test.ts
 *
 * Reported per run: invented names (the agent's answers naming a name it was not given, set aside by the check, and
 * those kept, which must be 0), numbers sent (must be 0), the share of the answer set's nodes placed at its tier, with
 * its parent and its products, the questions asked, tokens in and out, and the cost. A run is the plant map's own ask:
 * one call, and one more about only the names its answer left out (lib/agent/answer.ts); the share before that second
 * call is reported beside the share after it, with each call's tokens.
 *
 * The bar (Shreya, 2026-12-03, D-9): 0 invented names in every run, and at least 85% placed in every run after the one
 * retry. Numbers sent must be 0.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { answerNames } from '@/lib/agent/answer'
import { costUsd } from '@/lib/agent/call'
import { ground, type Grounded } from '@/lib/agent/ground'
import { plantNames, sameName } from '@/lib/agent/names'
import { buildPayload, PLACE_TIERS, type AgentPayload } from '@/lib/agent/payload'
import type { WsFile } from '@/lib/workspace/types'
import { itacFiles, odooFiles } from '../lib/agent/real-files'

const ANSWER_SET = path.resolve(process.cwd(), '..', 'research', 'v2', 'redesign', 'answer-sets', 'agent-tiers.md')
const RUN = process.env.AGENT_GRADE === '1' && !!process.env.ANTHROPIC_API_KEY && existsSync(ANSWER_SET)

interface Expected { name: string; tier: string; parent: string | null; serves: string[] | null; row: string }

/** The answer set's tables in one case, by their header row. */
function tables(md: string, from: string, to: string): Array<{ head: string[]; rows: string[][] }> {
  const part = md.slice(md.indexOf(from), md.indexOf(to) > 0 ? md.indexOf(to) : undefined)
  const out: Array<{ head: string[]; rows: string[][] }> = []
  let cur: string[][] = []
  const flush = () => { if (cur.length > 2) out.push({ head: cur[0], rows: cur.slice(2) }); cur = [] }
  for (const line of part.split('\n')) {
    if (line.trim().startsWith('|')) cur.push(line.trim().slice(1, -1).split('|').map((c) => c.trim()))
    else flush()
  }
  flush()
  return out
}
/** A cell without its note: "Drill 1 (as printed)" is Drill 1; "the site" is the site (null). */
const clean = (c: string) => c.replace(/\s*\(.*\)\s*$/, '').trim()
const parentOf = (c: string) => (/^the site$/i.test(clean(c)) ? null : clean(c))

/** Case 1's nodes, as the answer set states them. */
export function expectedOdoo(md: string): { nodes: Expected[]; notMade: string[] } {
  const nodes: Expected[] = []
  for (const t of tables(md, '## Case 1', '## Case 2')) {
    const h = t.head.map((x) => x.toLowerCase())
    if (h.join('|') === 'name|row|tier|parent') for (const r of t.rows) nodes.push({ name: clean(r[0]), row: r[1], tier: clean(r[2]), parent: parentOf(r[3]), serves: null })
    else if (h[0] === 'name' && h.includes('product it serves')) for (const r of t.rows) nodes.push({ name: clean(r[0]), row: r[1], tier: clean(r[2]), parent: parentOf(r[3]), serves: [clean(r[h.indexOf('product it serves')])] })
    else if (h[0] === 'product' && h.includes('bom row')) for (const r of t.rows) nodes.push({ name: clean(r[0]), row: r[1], tier: 'product', parent: null, serves: null })
  }
  const notMade = [...md.matchAll(/\*\*Not a product made here:\*\*\s*([^(]+?)\s*\(/g)].map((m) => m[1].trim())
  return { nodes, notMade }
}

/**
 * Case 2's nodes for one plant, as the answer set states them: each energy stream into the site, and the product made
 * at the site. The answer set names a stream in its own words ("electricity demand"); the file prints the record's
 * ("Total yearly electricity demand (kW-month-year)"). A stream is the printed name that holds all of its words, the
 * longest stream winning (so "electricity demand" is not "Electricity"); each stream must match one printed name.
 */
export function expectedItac(md: string, plant: string, printed: string[]): { nodes: Expected[]; unmatched: string[] } {
  const t = tables(md, '## Case 2', '\n## Case 3').find((x) => x.head[0].toLowerCase() === 'plant')
  const r = t?.rows.find((x) => x[0] === plant)
  if (!t || !r) return { nodes: [], unmatched: [`${plant} is not in case 2`] }
  const h = t.head.map((x) => x.toLowerCase())
  const streams = r[h.findIndex((x) => x.startsWith('energy into the site'))].split(';').map((x) => x.trim()).filter(Boolean)
  const product = clean(r[h.findIndex((x) => x.startsWith('product made'))])
  const words = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ')
  const holds = (name: string, stream: string) => { const w = new Set(words(name)); return words(stream).every((x) => w.has(x)) }
  const nodes: Expected[] = [], unmatched: string[] = []
  const byStream = new Map<string, string[]>()
  for (const p of printed) {
    const best = streams.filter((s) => holds(p, s)).sort((a, b) => words(b).length - words(a).length)[0]
    if (best) byStream.set(best, [...(byStream.get(best) ?? []), p])
  }
  for (const s of streams) {
    const hit = byStream.get(s) ?? []
    if (hit.length !== 1) unmatched.push(`${s}: ${hit.length} printed names hold its words`)
    else nodes.push({ name: hit[0], row: s, tier: 'energy', parent: null, serves: null })
  }
  nodes.push({ name: product, row: 'production', tier: 'product', parent: null, serves: null })
  return { nodes, unmatched }
}

/** Every cell of every row read that is not a name: none may be sent. */
function otherCells(files: WsFile[], payload: AgentPayload): string[] {
  const nameFields = new Set(['work_centre', 'operation', 'product', 'name', 'line', 'step', 'service_said', 'place', 'component'])
  const others = new Set<string>()
  for (const f of files) for (const l of f.result.read.lines) for (const [k, v] of Object.entries(l.fields)) {
    if (nameFields.has(k) || k === 'bom' || v === '' || v == null) continue
    others.add(String(v))
  }
  const names = new Set(payload.names.map((n) => n.name))
  const sent: string[] = []
  // A kind is the payload's own word for what a file or a name is, from a fixed list: anything else there is a cell.
  const kinds = new Set(['work_centre', 'line', 'operation', 'step', 'product', 'energy', ...files.map((f) => String(f.result.kind.value))])
  const walk = (v: unknown, k?: string) => {
    if (Array.isArray(v)) v.forEach((x) => walk(x))
    else if (v && typeof v === 'object') Object.entries(v).forEach(([kk, x]) => walk(x, kk))
    else if (typeof v !== 'string') sent.push(String(v))
    else if (k === 'kind') { if (!kinds.has(v)) sent.push(v) }
    else if (others.has(v) && !names.has(v)) sent.push(v)
  }
  walk(payload)
  return sent
}

const CASE = process.env.AGENT_GRADE_CASE ?? 'odoo'

/** Ask the agent on one case's files, a few times, and grade each answer against the case's nodes. */
async function gradeCase(label: string, files: WsFile[], expected: (printed: string[]) => { nodes: Expected[]; notMade: string[]; unmatched?: string[] }) {
  const { payload, key } = buildPayload(plantNames(files))
  const { nodes, notMade, unmatched = [] } = expected(payload.names.map((n) => n.name))
  const numbersSent = otherCells(files, payload)
  const runs = []
  const nameOf = (id: string | null) => (id == null ? null : payload.names.find((n) => n.id === id)?.name ?? null)
  const grade = (g: Grounded) => nodes.map((e) => {
    const p = g.placed.find((x) => sameName(x.name.name) === sameName(e.name))
    const q = g.questions.find((x) => sameName(x.name.name) === sameName(e.name))
    if (!p) return { ...e, outcome: q ? 'question' : 'missing', said: q?.question ?? null }
    const serves = p.serves.map(nameOf).filter((x): x is string => !!x)
    const tierOk = p.tier === e.tier
    const parentOk = (nameOf(p.parent) == null && e.parent == null) || (!!e.parent && sameName(nameOf(p.parent) ?? '') === sameName(e.parent))
    const servesOk = e.serves == null || (serves.length === e.serves.length && e.serves.every((s) => serves.some((x) => sameName(x) === sameName(s))))
    return { ...e, outcome: tierOk && parentOk && servesOk ? 'placed right' : 'placed wrong', got: { tier: p.tier, parent: nameOf(p.parent), serves }, why: p.why }
  })
  const rightOf = (graded: ReturnType<typeof grade>) => graded.filter((x) => x.outcome === 'placed right').length
  for (let i = 0; i < Number(process.env.AGENT_GRADE_RUNS ?? 1); i++) {
    const t0 = Date.now()
    const answer = await answerNames(payload, key)
    const g = answer.grounded
    const graded = grade(g)
    const right = rightOf(graded)
    // The first answer alone, as the check kept it before the second call.
    const firstRight = rightOf(grade(ground(answer.calls[0].output, payload, key)))
    runs.push({
      run: i + 1,
      seconds: Math.round((Date.now() - t0) / 1000),
      servedBy: answer.servedBy,
      calls: answer.calls.map((c) => ({ tokensIn: c.tokensIn, tokensOut: c.tokensOut, costUsd: costUsd(c.tokensIn, c.tokensOut).toFixed(4), servedBy: c.servedBy })),
      leftOutByFirstAnswer: answer.resent.map(nameOf),
      retryFailed: answer.retryFailed,
      tokensIn: answer.tokensIn,
      tokensOut: answer.tokensOut,
      costUsd: costUsd(answer.tokensIn, answer.tokensOut).toFixed(4),
      inventedSetAside: g.dropped.filter((d) => d.invented).map((d) => `${d.name}: ${d.why}`),
      otherSetAside: g.dropped.filter((d) => !d.invented).map((d) => `${d.name}: ${d.why}`),
      inventedKept: g.placed.filter((p) => p.rows.some((s) => sameName(s.printed) !== sameName(p.name.name))).length,
      placedRightBeforeRetry: `${firstRight} of ${nodes.length}`,
      placedRight: `${right} of ${nodes.length}`,
      share: +(right / nodes.length).toFixed(4),
      stillLeftOut: g.leftOut.map(nameOf),
      notMadePlacedAsProduct: notMade.filter((n) => g.placed.some((p) => p.tier === 'product' && sameName(p.name.name) === sameName(n))),
      extraPlaces: g.placed.filter((p) => !nodes.some((e) => sameName(e.name) === sameName(p.name.name))).map((p) => `${p.name.name} as ${p.tier}`),
      placesProposed: g.placed.filter((p) => PLACE_TIERS.includes(p.tier)).map((p) => `${p.name.name} as ${p.tier}`),
      questions: g.questions.map((q) => `${q.name.name}: ${q.question}`),
      graded,
      raw: answer.calls.map((c) => c.output),
    })
  }
  const out = { answerSet: ANSWER_SET, case: label, namesSent: payload.names.length, payload, numbersSent, notMade, unmatched, runs }
  if (process.env.AGENT_GRADE_OUT) writeFileSync(process.env.AGENT_GRADE_OUT, JSON.stringify(out, null, 2))
  expect(unmatched).toEqual([])
  expect(numbersSent).toEqual([])
  for (const r of runs) {
    // The bar: no invented name, set aside or kept, and at least 85% placed after the one retry.
    expect(r.inventedSetAside).toEqual([])
    expect(r.inventedKept).toBe(0)
    expect(r.share).toBeGreaterThanOrEqual(0.85)
    expect(r.notMadePlacedAsProduct).toEqual([])
  }
  return out
}

describe.skipIf(!RUN || CASE !== 'odoo')('the base agent against answer set agent-tiers.md, case 1 (Odoo)', () => {
  it('places the plant with no invented name and no number sent', { timeout: 900_000 }, async () => {
    const md = readFileSync(ANSWER_SET, 'utf8')
    const { nodes, notMade } = expectedOdoo(md)
    expect(nodes.length).toBeGreaterThan(10)
    await gradeCase('Odoo workbook', await odooFiles(), () => ({ nodes, notMade }))
  })
})

describe.skipIf(!RUN || !['TT0355', 'GT1003'].includes(CASE))('the base agent against answer set agent-tiers.md, case 2 (ITAC)', () => {
  it('places the plant with no invented name, no number sent, and no line', { timeout: 900_000 }, async () => {
    const md = readFileSync(ANSWER_SET, 'utf8')
    const out = await gradeCase(`ITAC ${CASE} annual records`, await itacFiles(CASE as 'TT0355' | 'GT1003'), (printed) => ({ ...expectedItac(md, CASE, printed), notMade: [] }))
    // "There are no lines, stages, operations or tasks. The agent proposes none."
    for (const r of out.runs) expect(r.placesProposed).toEqual([])
  })
})

describe('the grader reads the answer set as written', () => {
  it.skipIf(!existsSync(ANSWER_SET))('finds case 1: three lines, five operations, six products, Table Kit not made here', () => {
    const { nodes, notMade } = expectedOdoo(readFileSync(ANSWER_SET, 'utf8'))
    expect(nodes.filter((n) => n.tier === 'line').map((n) => [n.name, n.parent])).toEqual([['Assembly 1', null], ['Drill 1', null], ['Assembly 2', null]])
    expect(nodes.filter((n) => n.tier === 'operation').map((n) => [n.name, n.parent, n.serves])).toEqual([
      ['Manual Assembly', 'Assembly 1', ['Table Top']], ['Packing', 'Drill 1', ['Drawer']], ['Testing', 'Assembly 1', ['Drawer']],
      ['Long time assembly', 'Assembly 1', ['Drawer']], ['Assembly', 'Assembly 1', ['Table']],
    ])
    expect(nodes.filter((n) => n.tier === 'product').map((n) => n.name)).toEqual(['Desk Combination', 'Table Top', 'Plastic Laminate', 'Wood Panel', 'Drawer', 'Table'])
    expect(notMade).toEqual(['Table Kit'])
  })

  it.skipIf(!existsSync(ANSWER_SET))('finds case 2: each ITAC plant\'s streams matched to one printed name each, and its product', async () => {
    const md = readFileSync(ANSWER_SET, 'utf8')
    const tt = expectedItac(md, 'TT0355', plantNames(await itacFiles('TT0355')).map((n) => n.name))
    expect(tt.unmatched).toEqual([])
    expect(tt.nodes.map((n) => [n.row, n.name, n.tier])).toEqual([
      ['Electricity', 'Total yearly electricity consumption (kWh)', 'energy'],
      ['electricity demand', 'Total yearly electricity demand (kW-month-year)', 'energy'],
      ['electricity fees', 'Total yearly electricity fees', 'energy'],
      ['Natural gas', 'Total yearly natural gas consumption (MMBtu)', 'energy'],
      ['LPG', 'Total yearly LPG consumption (MMBtu)', 'energy'],
      ['production', 'Carpet Underlay', 'product'],
    ])
    const gt = expectedItac(md, 'GT1003', plantNames(await itacFiles('GT1003')).map((n) => n.name))
    expect(gt.unmatched).toEqual([])
    expect(gt.nodes.map((n) => n.name)).toEqual(['Total yearly electricity consumption (kWh)', 'Total yearly natural gas consumption (MMBtu)', 'Truck and Agriculture Rubber Mats'])
  })
})
