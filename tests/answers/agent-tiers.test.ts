/**
 * The base agent graded against discovery's answer set (research/v2/redesign/answer-sets/agent-tiers.md), read here
 * at run time: this file writes no expectation of its own. Case 1, the Odoo workbook, read by the real local intake.
 *
 * Each run calls the Anthropic API and spends credit, so it runs only when asked:
 *   AGENT_GRADE=1 AGENT_GRADE_RUNS=1 AGENT_GRADE_OUT=<file.json> node --env-file=.env.agent.local \
 *     node_modules/vitest/vitest.mjs run -c vitest.answers.config.ts tests/answers/agent-tiers.test.ts
 *
 * Reported per run: invented names (the agent's answers naming a name it was not given, set aside by the check, and
 * those kept, which must be 0), numbers sent (must be 0), the share of the answer set's nodes placed at its tier, with
 * its parent and its products, the questions asked, tokens in and out, and the cost.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { askAgent, costUsd } from '@/lib/agent/call'
import { ground } from '@/lib/agent/ground'
import { plantNames, sameName } from '@/lib/agent/names'
import { buildPayload, type AgentPayload } from '@/lib/agent/payload'
import type { WsFile } from '@/lib/workspace/types'
import { odooFiles } from '../lib/agent/real-files'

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

/** Every cell of every row read that is not a name: none may be sent. */
function otherCells(files: WsFile[], payload: AgentPayload): string[] {
  const nameFields = new Set(['work_centre', 'operation', 'product', 'name', 'line', 'step', 'service', 'stream', 'energy', 'fuel', 'component'])
  const others = new Set<string>()
  for (const f of files) for (const l of f.result.read.lines) for (const [k, v] of Object.entries(l.fields)) {
    if (nameFields.has(k) || k === 'bom' || v === '' || v == null) continue
    others.add(String(v))
  }
  const names = new Set(payload.names.map((n) => n.name))
  const sent: string[] = []
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk)
    else if (v && typeof v === 'object') Object.values(v).forEach(walk)
    else if (typeof v !== 'string') sent.push(String(v))
    else if (others.has(v) && !names.has(v)) sent.push(v)
  }
  walk(payload)
  return sent
}

describe.skipIf(!RUN)('the base agent against answer set agent-tiers.md, case 1 (Odoo)', () => {
  it('places the plant with no invented name and no number sent', { timeout: 900_000 }, async () => {
    const { nodes, notMade } = expectedOdoo(readFileSync(ANSWER_SET, 'utf8'))
    expect(nodes.length).toBeGreaterThan(10)
    const files = await odooFiles()
    const { payload, key } = buildPayload(plantNames(files))
    const numbersSent = otherCells(files, payload)
    const runs = []
    for (let i = 0; i < Number(process.env.AGENT_GRADE_RUNS ?? 1); i++) {
      const t0 = Date.now()
      const answer = await askAgent(payload)
      const g = ground(answer.output, payload, key)
      const nameOf = (id: string | null) => (id == null ? null : payload.names.find((n) => n.id === id)?.name ?? null)
      const graded = nodes.map((e) => {
        const p = g.placed.find((x) => sameName(x.name.name) === sameName(e.name))
        const q = g.questions.find((x) => sameName(x.name.name) === sameName(e.name))
        if (!p) return { ...e, outcome: q ? 'question' : 'missing', said: q?.question ?? null }
        const serves = p.serves.map(nameOf).filter((x): x is string => !!x)
        const tierOk = p.tier === e.tier
        const parentOk = (nameOf(p.parent) == null && e.parent == null) || (!!e.parent && sameName(nameOf(p.parent) ?? '') === sameName(e.parent))
        const servesOk = e.serves == null || (serves.length === e.serves.length && e.serves.every((s) => serves.some((x) => sameName(x) === sameName(s))))
        return { ...e, outcome: tierOk && parentOk && servesOk ? 'placed right' : 'placed wrong', got: { tier: p.tier, parent: nameOf(p.parent), serves }, why: p.why }
      })
      const right = graded.filter((x) => x.outcome === 'placed right').length
      runs.push({
        run: i + 1,
        seconds: Math.round((Date.now() - t0) / 1000),
        servedBy: answer.servedBy,
        tokensIn: answer.tokensIn,
        tokensOut: answer.tokensOut,
        costUsd: costUsd(answer.tokensIn, answer.tokensOut).toFixed(4),
        inventedSetAside: g.dropped.filter((d) => d.invented).map((d) => `${d.name}: ${d.why}`),
        otherSetAside: g.dropped.filter((d) => !d.invented).map((d) => `${d.name}: ${d.why}`),
        inventedKept: g.placed.filter((p) => p.rows.some((s) => sameName(s.printed) !== sameName(p.name.name))).length,
        placedRight: `${right} of ${nodes.length}`,
        share: +(right / nodes.length).toFixed(4),
        notMadePlacedAsProduct: notMade.filter((n) => g.placed.some((p) => p.tier === 'product' && sameName(p.name.name) === sameName(n))),
        extraPlaces: g.placed.filter((p) => !nodes.some((e) => sameName(e.name) === sameName(p.name.name))).map((p) => `${p.name.name} as ${p.tier}`),
        questions: g.questions.map((q) => `${q.name.name}: ${q.question}`),
        graded,
        raw: answer.output,
      })
    }
    const out = { answerSet: ANSWER_SET, case: 'Odoo workbook', namesSent: payload.names.length, payload, numbersSent, notMade, runs }
    if (process.env.AGENT_GRADE_OUT) writeFileSync(process.env.AGENT_GRADE_OUT, JSON.stringify(out, null, 2))
    expect(numbersSent).toEqual([])
    for (const r of runs) {
      expect(r.inventedKept).toBe(0)
      expect(r.notMadePlacedAsProduct).toEqual([])
    }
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
})
