/**
 * The plant map's journey on the database: an empty company drops the Odoo demo workbook (corpus/erp-odoo, the tiers
 * case of answer set agent-tiers.md), answers what its tabs ask with the proposed answers, and the names the map uses
 * are read from the kept readings. Then the agent's proposals are kept as rows (S15: the run, each proposal, its
 * citations), a person accepts them once and saves, the accepted places hang under the site's place (S10), and the
 * drawing shows the plant.
 *
 * Two ways in:
 * - "with the agent" calls the Anthropic API (AGENT_JOURNEY=1 and a key with credit; it spends credit).
 * - "the storage and the drawing" feeds the same path a model answer written here by hand in the shape the API
 *   returns, naming only the workbook's own names and rows, so the rows, the decided-once rule and the places are
 *   checked without the API. It is a check of the storage, not of the agent.
 * Saving places uses Stage 4's place columns (migrate-249). The ITAC check drops TT0355's year and reads the product's
 * share from Stage 4's share run (S13 rows), with a hand-written answer in the same way.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { company, query, request, type Company } from './support'
import type { ApiResponse } from '@/lib/workspace/api'
import { withBooks } from '@/lib/ledger/books'
import { ground } from '@/lib/agent/ground'
import { buildPayload } from '@/lib/agent/payload'
import { mapState, namesOf, propose, save } from '@/lib/agent/plant-map'
import { finishRun, keepProposals, siteOf, startRun, type Decision, type ProposalRow } from '@/lib/agent/store'

const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(process.cwd(), '..', 'corpus')
const BOOK = 'odoo-demo-exports-as-tabs.xlsx'
const ok = (res: ApiResponse) => { expect(res.status, JSON.stringify(res.json)).toBe(200); return res.json as any }
const call = (ctx: Company, method: 'GET' | 'POST', p: string, body?: unknown) => request(ctx, { method, path: p.split('/').filter(Boolean), body })

/** An empty company with the workbook dropped and every question answered as proposed. */
async function odooCompany(label: string): Promise<Company> {
  const ctx = await company(label)
  ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(path.join(CORPUS, 'erp-odoo', BOOK)), name: BOOK } }))
  for (const f of ok(await call(ctx, 'GET', '/files')).files as any[]) {
    const one = ok(await call(ctx, 'GET', `/files/${f.id}`))
    if (one.result.asked.length) ok(await call(ctx, 'POST', `/files/${f.id}/answers`, { answers: Object.fromEntries(one.result.asked.map((q: any) => [q.code, q.proposed])) }))
  }
  return ctx
}
const inBooks = <T,>(ctx: Company, fn: (conn: any) => Promise<T>) => withBooks(ctx.userId, ctx.orgId, fn)
const hasPlaces = async (ctx: Company) => (await query(ctx, `SELECT 1 FROM information_schema.columns WHERE table_name = 'cost_centers' AND column_name = 'place_kind'`)).length > 0
const acceptAll = (ps: ProposalRow[]): Decision[] => ps.filter((p) => p.status === 'draft' && !p.question).map((p) => ({ proposal: p.id, accept: true }))

describe('the plant map journey', () => {
  // The storage check's company and run, kept for its Save step.
  let ctx: Company
  let runId: number

  it('the storage and the drawing: names from the kept readings, proposals kept as rows, drawn as drafts', async () => {
    ctx = await odooCompany('Plant map storage')
    const names = await inBooks(ctx, (conn) => namesOf(conn, ctx.orgId))
    expect(names.map((n) => `${n.kind}:${n.name}`).sort()).toEqual([
      'operation:Assembly', 'operation:Long time assembly', 'operation:Manual Assembly', 'operation:Packing', 'operation:Testing',
      'product:Desk Combination', 'product:Drawer', 'product:Plastic Laminate', 'product:Table', 'product:Table Top', 'product:Wood Panel',
      'work_centre:Assembly 1', 'work_centre:Assembly 2', 'work_centre:Drill 1',
    ])
    // Every sighting is a kept document's row.
    expect(names.every((n) => n.seen.every((s) => s.documentId != null))).toBe(true)

    const { payload, key } = buildPayload(names)
    const id = (name: string) => payload.names.find((n) => n.name === name)!.id
    const rows = (name: string) => payload.names.find((n) => n.name === name)!.rows
    const p = (name: string, tier: any, parent: string | null, serves: string[] = []) => ({
      id: id(name), name, tier, parent: parent ? id(parent) : 'SITE', parent_name: parent ?? 'the site', serves: serves.map(id), rows: rows(name), why: 'written by hand for the storage check',
    })
    // A hand-written answer: three lines, four operations, the products; Manual Assembly left out (it becomes a question).
    const answer = {
      placed: [
        p('Assembly 1', 'line', null, ['Drawer', 'Table']), p('Drill 1', 'line', null, ['Drawer']), p('Assembly 2', 'line', null),
        p('Packing', 'operation', 'Drill 1', ['Drawer']), p('Testing', 'operation', 'Assembly 1', ['Drawer']),
        p('Long time assembly', 'operation', 'Assembly 1', ['Drawer']), p('Assembly', 'operation', 'Assembly 1', ['Table']),
        ...['Desk Combination', 'Table Top', 'Plastic Laminate', 'Wood Panel', 'Drawer', 'Table'].map((n) => p(n, 'product', null)),
      ],
      questions: [],
    }
    const g = ground(answer as any, payload, key)
    expect(g.dropped).toEqual([])
    runId = await inBooks(ctx, async (conn) => {
      const site = await siteOf(conn, ctx.orgId)
      const run = await startRun(conn, ctx.orgId, ctx.userId, site.facilityId, 'hand-written answer', payload.names.length)
      await keepProposals(conn, ctx.orgId, run, 'hand-written answer', g)
      await finishRun(conn, ctx.orgId, run, { status: 'done', servedBy: null, tokensIn: 0, tokensOut: 0, kept: g.placed.length + g.questions.length, dropped: 0 })
      return run
    })

    // S15 in rows: one run, a proposal per name, citations to the kept documents' rows, the serves rows.
    const props = await query(ctx, `SELECT printed_name, item_kind, proposed_tier, question, status FROM agent_proposals WHERE org_id = ? AND run_id = ? ORDER BY printed_name`, [ctx.orgId, runId])
    expect(props).toHaveLength(14)
    expect(props.find((x: any) => x.printed_name === 'Manual Assembly')).toMatchObject({ proposed_tier: null, question: 'Where does Manual Assembly go on the plant map? It was not placed.', status: 'draft' })
    const cites = await query(ctx, `SELECT p.printed_name, c.row_ref, d.file_name FROM agent_citations c JOIN agent_proposals p ON p.proposal_id = c.proposal_id JOIN documents d ON d.document_id = c.document_id WHERE c.org_id = ? AND p.printed_name = 'Testing' ORDER BY c.row_ref`, [ctx.orgId])
    expect(cites.map((c: any) => [c.file_name, c.row_ref])).toEqual([[`${BOOK} › operations.csv`, "row 4"]])
    const run = (await query(ctx, `SELECT status, names_sent, kept, dropped, CASE WHEN finished_at IS NULL THEN 'no' ELSE 'yes' END AS finished FROM agent_runs WHERE run_id = ?`, [runId]))[0]
    expect(run).toMatchObject({ status: 'done', names_sent: 14, kept: 14, dropped: 0, finished: 'yes' })

    // Before any decision: every placement is a draft, drawn dashed.
    const state = await inBooks(ctx, (conn) => mapState(conn, ctx.orgId))
    expect(state.drawing.lanes.map((l) => [l.line.name, l.line.look, l.inside.map((x) => x.name)])).toEqual([
      ['Assembly 1', 'draft', ['Testing', 'Long time assembly', 'Assembly']], ['Drill 1', 'draft', ['Packing']], ['Assembly 2', 'draft', []],
    ])
    expect(state.drawing.products.every((x) => x.share.said === "its share of the site's energy is not worked out yet")).toBe(true)
  })

  it('Save: accepted once, the places written under the site (needs Stage 4\'s place columns)', async (t) => {
    if (!ctx || !(await hasPlaces(ctx))) { t.skip(); return }
    let state = await inBooks(ctx, (conn) => mapState(conn, ctx.orgId))
    // Accept the placements, put Manual Assembly where the operations tab prints it, reject nothing, save.
    const all = state.proposals
    const manual = all.find((x) => x.name === 'Manual Assembly')!
    const a1 = all.find((x) => x.name === 'Assembly 1')!
    const saved = await save(ctx.userId, ctx.orgId, runId, [...acceptAll(all), { proposal: manual.id, accept: true, tier: 'operation', parent: a1.id }])
    expect(saved).toEqual({ accepted: 14, rejected: 0, places: 8 })
    state = await inBooks(ctx, (conn) => mapState(conn, ctx.orgId))
    expect(state.drawing.lanes.map((l) => [l.line.name, l.line.look, l.inside.map((x) => `${x.name}:${x.look}`)])).toEqual([
      ['Assembly 1', 'accepted', ['Manual Assembly:accepted', 'Testing:accepted', 'Long time assembly:accepted', 'Assembly:accepted']],
      ['Drill 1', 'accepted', ['Packing:accepted']], ['Assembly 2', 'accepted', []],
    ])
    // The places the accepted proposals wrote hang under the site's place, as S10 keeps them (the books' own default
    // centre, which migrate-249 puts under the site as a line, is not one of them).
    const places = await query(ctx, `SELECT c.center_name, c.place_kind, p.center_name AS parent, p.place_kind AS parent_kind FROM cost_centers c LEFT JOIN cost_centers p ON p.cost_center_id = c.parent_id WHERE c.org_id = ? AND c.cost_center_id IN (SELECT place_id FROM agent_proposals WHERE org_id = ? AND place_id IS NOT NULL) ORDER BY c.place_kind, c.center_name`, [ctx.orgId, ctx.orgId])
    expect(places.map((x: any) => `${x.place_kind} ${x.center_name} < ${x.parent_kind} ${x.parent_kind === 'site' ? 'site' : x.parent}`)).toEqual([
      'line Assembly 1 < site site', 'line Assembly 2 < site site', 'line Drill 1 < site site',
      'operation Assembly < line Assembly 1', 'operation Long time assembly < line Assembly 1', 'operation Manual Assembly < line Assembly 1',
      'operation Packing < line Drill 1', 'operation Testing < line Assembly 1',
    ])
    // AG-2: decided once. A second decision on the same proposal is refused, and the row cannot be changed behind it.
    await expect(save(ctx.userId, ctx.orgId, runId, [{ proposal: a1.id, accept: false }])).rejects.toThrow('Assembly 1 was accepted already: a proposal is decided once')
    await expect(inBooks(ctx, (conn) => conn.query(`UPDATE agent_proposals SET status = 'rejected' WHERE proposal_id = ?`, [a1.id]))).rejects.toThrow()
  })

  it("an ITAC plant's year: one stream per service, the product drawn with its share from the share run (S13 rows)", async () => {
    // TT0355's year as Stage 4's gate sets it up: an empty company drops the workbook, confirms both tabs, posts the energy.
    const c = await company('Plant map ITAC')
    const book = 'TT0355-annual-records.xlsx'
    ok(await request(c, { method: 'POST', path: ['files'], file: { buf: readFileSync(path.join(CORPUS, 'itac', book)), name: book } }))
    const files = ok(await call(c, 'GET', '/files')).files as any[]
    const tab = (t: string) => files.find((f) => f.name === `${book} › ${t}.csv`)
    for (const t of ['Energy', 'Production']) {
      const q = ok(await call(c, 'GET', `/files/${tab(t).id}`)).result.asked.find((x: any) => x.code === 'confirm_columns')
      if (q) ok(await call(c, 'POST', `/files/${tab(t).id}/answers`, { answers: { confirm_columns: q.proposed } }))
    }
    ok(await call(c, 'POST', `/files/${tab('Energy').id}/post`, { vendor: 'Utility (the ITAC record does not name it)' }))
    ok(await call(c, 'POST', '/site/facility', { region_code: 'SRVC' }))

    const names = await inBooks(c, (conn) => namesOf(conn, c.orgId))
    expect(names.map((n) => `${n.kind}:${n.name}`)).toEqual([
      'energy:Total yearly electricity consumption (kWh)', 'energy:Total yearly electricity demand (kW-month-year)', 'energy:Total yearly electricity fees',
      'energy:Total yearly LPG consumption (MMBtu)', 'energy:Total yearly natural gas consumption (MMBtu)', 'product:Carpet Underlay',
    ])
    // A hand-written answer in the API's shape (each stream into the site, the product made at the site): the storage
    // and the drawing, not the agent.
    const { payload, key } = buildPayload(names)
    const answer = { placed: payload.names.map((n) => ({ id: n.id, name: n.name, tier: n.kind === 'energy' ? 'energy' : 'product', parent: 'SITE', parent_name: 'the site', serves: [], rows: n.rows, why: 'written by hand for the storage check' })), questions: [] }
    const g = ground(answer as any, payload, key)
    expect(g.dropped).toEqual([])
    const run = await inBooks(c, async (conn) => {
      const site = await siteOf(conn, c.orgId)
      const r = await startRun(conn, c.orgId, c.userId, site.facilityId, 'hand-written answer', payload.names.length)
      await keepProposals(conn, c.orgId, r, 'hand-written answer', g)
      await finishRun(conn, c.orgId, r, { status: 'done', servedBy: null, tokensIn: 0, tokensOut: 0, kept: g.placed.length, dropped: 0 })
      return r
    })
    const before = await inBooks(c, (conn) => mapState(conn, c.orgId))
    expect(await save(c.userId, c.orgId, run, acceptAll(before.proposals))).toEqual({ accepted: 6, rejected: 0, places: 0 })
    const d = (await inBooks(c, (conn) => mapState(conn, c.orgId))).drawing

    // No line: the site as a whole. One stream per service; electricity used, demand and fees are its three rows.
    expect(d.lanes).toEqual([])
    expect(d.streams.map((s) => [s.name, s.printed.length, s.look])).toEqual([['Electricity', 3, 'accepted'], ['Natural gas', 1, 'accepted'], ['LPG', 1, 'accepted']])
    // The streams add up to the site's bills, to the cent (the engine's figures, as Site gives them).
    const streams = d.streams.reduce((a, s) => a + Math.round(Number(s.cost) * 100), 0)
    expect((streams / 100).toFixed(2)).toBe(Number(d.site.cost).toFixed(2))
    // The product's share is the share run's own row (allocation_run_lines), and with the remainder it ties to the bills.
    const lines = await query(c, `SELECT l.made_name, l.cost::text AS cost, l.kg_co2e::text AS kg, r.bills_cost::text AS bills_cost, r.bills_kg::text AS bills_kg
                                    FROM allocation_run_lines l JOIN allocation_runs r ON r.run_id = l.run_id WHERE l.org_id = ? AND r.run_id = (SELECT max(run_id) FROM allocation_runs WHERE org_id = ?) ORDER BY l.line_id`, [c.orgId, c.orgId])
    const mine = lines.find((l: any) => l.made_name === 'Carpet Underlay')
    expect(mine).toBeTruthy()
    expect(d.products.map((x) => [x.name, x.look, x.share.cost, x.share.kg])).toEqual([['Carpet Underlay', 'accepted', Number(mine.cost).toFixed(2), Number(mine.kg).toFixed(3)]])
    expect(Number(d.products[0].share.cost) + Number(d.remainder?.cost ?? 0)).toBeCloseTo(Number(mine.bills_cost), 2)
    expect(d.site.cost).toBe(Number(mine.bills_cost).toFixed(2))
  })

  it.skipIf(process.env.AGENT_JOURNEY !== '1' || !process.env.ANTHROPIC_API_KEY)('with the agent: ask, accept the drafts, save, and the drawing shows the plant', { timeout: 600_000 }, async (t) => {
    const ctx = await odooCompany('Plant map with the agent')
    const out = await propose(ctx.userId, ctx.orgId)
    expect(out.dropped.filter((d) => d.invented)).toEqual([])
    let state = await inBooks(ctx, (conn) => mapState(conn, ctx.orgId))
    expect(state.run?.status).toBe('done')
    expect(state.drawing.lanes.length).toBeGreaterThan(0)
    if (!(await hasPlaces(ctx))) { t.skip(); return }
    // A person accepts the drafts once, and answers a question about a product as made here: its recipe's type in the
    // workbook is "Manufacture this product" (a question about anything else is left open).
    const answers: Decision[] = state.proposals.filter((p) => p.question && p.kind === 'product').map((p) => ({ proposal: p.id, accept: true, tier: 'product', parent: null }))
    const saved = await save(ctx.userId, ctx.orgId, out.runId, [...acceptAll(state.proposals), ...answers])
    state = await inBooks(ctx, (conn) => mapState(conn, ctx.orgId))
    if (process.env.AGENT_JOURNEY_OUT) writeFileSync(process.env.AGENT_JOURNEY_OUT, JSON.stringify({ run: state.run, saved, questions: state.proposals.filter((p) => p.question).map((p) => `${p.name}: ${p.question}`), lanes: state.drawing.lanes.map((l) => [l.line.name, l.line.look, l.inside.map((x) => `${x.name}:${x.look}`)]), products: state.drawing.products.map((x) => [x.name, x.look, x.through.length]), leftOff: state.drawing.leftOff }, null, 2))
    expect(state.drawing.lanes.every((l) => l.line.look === 'accepted')).toBe(true)
    expect(state.drawing.products.map((x) => x.name).sort()).toEqual(['Desk Combination', 'Drawer', 'Plastic Laminate', 'Table', 'Table Top', 'Wood Panel'])
  })
})
