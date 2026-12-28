/**
 * Suggestions on Plan (V2 sprint T7), from an empty company to a cut on Plan: CC0015 built from its files, its waste
 * manifests and hauler's invoices (SIMULATED, tagged in each file) dropped on Records, the engine's list worked out,
 * accepted and rejected, and what would be sent to the expert read word for word. No model is called: the one "reply" is
 * a recorded one, written by hand, and the run it makes says so.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { withBooks } from '@/lib/ledger/books'
import { expertRequest } from '@/lib/agent/expert/ask'
import { askForSuggestions, expertState, saveSuggestions, workOut } from '@/lib/agent/expert/expert'
import { RECORDED } from '@/lib/agent/expert/store'
import { mapState } from '@/lib/agent/plant-map'
import { goodReply } from '../lib/agent/expert/replies'
import { company, query, request, type Company } from './support'
import { buildCC0015, call, CORPUS, ok } from './cc0015'

const HAND = JSON.parse(readFileSync(path.join(process.cwd(), 'tests/answers/expert/hand.json'), 'utf8'))
const DIR = path.join(CORPUS, 'base-plant-cc0015')
const state = (ctx: Company) => withBooks(ctx.userId, ctx.orgId, (conn) => expertState(conn, ctx.orgId))
const plan = async (ctx: Company) => ok(await call(ctx, 'GET', '/plan'))
const drop = async (ctx: Company, name: string) => {
  ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(path.join(DIR, name)), name } }))
  return (ok(await call(ctx, 'GET', '/files')).files as any[]).find((x) => x.name.startsWith(name)).id as string
}
const manifests = async (ctx: Company, density: string) => {
  for (const q of [1, 2, 3, 4]) {
    const name = `CC0015-waste-manifest-2023-Q${q}-simulated.json`, kept = (ok(await call(ctx, 'GET', '/files')).files as any[]).find((x) => x.name.startsWith(name))
    const id = kept?.id ?? await drop(ctx, name)
    const asked = ok(await call(ctx, 'GET', `/files/${id}`)).result.asked as any[]
    if (asked.some((x) => x.code === 'density:UN1268')) ok(await call(ctx, 'POST', `/files/${id}/answers`, { answers: { 'density:UN1268': density } }))
    ok(await call(ctx, 'POST', `/files/${id}/post`, {}))
  }
}
const invoices = async (ctx: Company) => {
  for (const q of [1, 2, 3, 4]) {
    const id = await drop(ctx, `CC0015-waste-invoice-2023-Q${q}-simulated.pdf`)
    ok(await call(ctx, 'POST', `/files/${id}/answers`, { answers: { confirm_reading: 'confirm' } }))
    ok(await call(ctx, 'POST', `/files/${id}/post`, { vendor: 'Hazardous waste hauler (simulated)', account: '5500' }))
  }
}

describe('T7: suggestions on Plan', () => {
  let ctx: Company
  beforeAll(async () => { ctx = await company('Expert CC0015'); await buildCC0015(ctx) }, 600_000)

  it('an empty company is told what to bring, and nothing is worked out', async () => {
    const empty = await company('Expert empty')
    const s = await state(empty)
    expect([s.ready, s.worked, s.suggestions, s.run]).toEqual([false, 0, [], null])
    await expect(workOut(empty.userId, empty.orgId)).rejects.toThrow(/Nothing to work from yet/)
  })

  it('with no key it says so, asks nothing, and refuses to pretend', async () => {
    const s = await state(ctx)
    expect(s.configured).toBe(false)
    await expect(askForSuggestions(ctx.userId, ctx.orgId, s.preview.stamp)).rejects.toThrow('The expert is not set up on this server, so nothing was sent.')
    expect(await query(ctx, `SELECT 1 FROM agent_runs WHERE org_id = ? AND task = 'expert'`, [ctx.orgId])).toEqual([])
  })

  it('with a key it stays off until it is switched on: nothing is sent, and the engine\'s list does not need it', async () => {
    const sent = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('nothing may be sent'))
    try {
      vi.stubEnv('ANTHROPIC_API_KEY', 'placeholder'); vi.stubEnv('EXPERT_AI', '')
      const s = await state(ctx)
      expect([s.configured, s.off]).toEqual([false, true])
      await expect(askForSuggestions(ctx.userId, ctx.orgId, s.preview.stamp)).rejects.toThrow('The AI expert is switched off, so nothing was sent.')
      expect(await query(ctx, `SELECT 1 FROM agent_runs WHERE org_id = ? AND task = 'expert'`, [ctx.orgId])).toEqual([])
      expect(s.worked).toBeGreaterThan(0)
      vi.stubEnv('EXPERT_AI', 'on')
      expect(await state(ctx)).toMatchObject({ configured: true, off: false })
      expect(sent).not.toHaveBeenCalled()
    } finally { vi.unstubAllEnvs(); sent.mockRestore() }
  })

  it('the engine\'s own list equals the hand answer, cites the bills, and never says a zero it does not know', { timeout: 300_000 }, async () => {
    // The trade is not on the bills: it is asked for, then given on Site.
    expect((await state(ctx)).missing.map((m) => m.code)).toContain('industry')
    ok(await call(ctx, 'POST', '/site/facility', { naics_code: '332999' }))
    await workOut(ctx.userId, ctx.orgId)
    const s = await state(ctx)
    expect([s.run!.kind, s.run!.servedBy, s.run!.costUsd, s.suggestions.length]).toEqual(['engine', null, null, 10])
    for (const c of s.suggestions) {
      expect(c.live, c.name).toBe(true)
      expect(c.saves === '0.00' || c.kg === '0', c.name).toBe(false)
      if (c.saves != null) expect(c.cites.length, c.name).toBeGreaterThan(0)
      if (c.saves == null || c.kg == null) expect(c.question, c.name).toBeTruthy()
    }
    const leaks = s.suggestions.find((c) => c.code === '2.4236')!, h = HAND['cc0015 2.4236']
    expect([leaks.saves, leaks.engine!.lines[0].quantity, leaks.engine!.savesFrom, leaks.engine!.savesTo]).toEqual([h.saves, h.units, h.savesFrom, h.savesTo])
    expect(leaks.cites[0].file).toMatch(/^CC0015-energy-records\.xlsx/)
  })

  it('CC0015\'s spent solvent: first the weight is asked for, then $ and kg equal the hand answer', { timeout: 600_000 }, async () => {
    // A manifest in gallons waits on Records for how heavy a gallon is: the same record is asked for here.
    await drop(ctx, 'CC0015-waste-manifest-2023-Q1-simulated.json')
    expect((await state(ctx)).missing.find((m) => m.code === 'waste_density')?.unlocks).toMatch(/weight/)
    await manifests(ctx, '0.78')
    expect((await state(ctx)).missing.map((m) => m.code)).toEqual(expect.arrayContaining(['hauler_invoices', 'chemical_purchases']))
    await workOut(ctx.userId, ctx.orgId)
    const asked = (await state(ctx)).records.find((r) => r.code === 'record:hauler_invoices')!
    expect([asked.status, asked.arrived]).toEqual(['draft', false])
    await invoices(ctx)
    expect((await state(ctx)).records.find((r) => r.id === asked.id)!.arrived).toBe(true)
    await workOut(ctx.userId, ctx.orgId)
    // The request for the invoices is closed by the new list: none stays open once its record is in.
    expect(await query(ctx, `SELECT status, reason FROM agent_proposals WHERE org_id = ? AND proposal_id = ?`, [ctx.orgId, asked.id])).toEqual([{ status: 'accepted', reason: 'The record is in.' }])
    const s = await state(ctx), c = s.suggestions.find((x) => x.code === 'reuse:UN1268')!, h = HAND.cc0015Solvent
    expect([c.saves, Number(c.kg).toFixed(3), c.engine!.reuse!.savesAtMost, Number(c.engine!.reuse!.kgAtMost).toFixed(3), c.engine!.reuse!.simulated]).toEqual([h.saves, h.kgCo2e, h.savesAtMost, h.kgCo2eAtMost, true])
    expect(c.question).toBe('What it saves on buying is not known: no purchase of it is on record.')
    expect(c.cites.map((x) => x.file).sort()).toEqual([1, 2, 3, 4].flatMap((q) => [`CC0015-waste-invoice-2023-Q${q}-simulated.pdf`, `CC0015-waste-manifest-2023-Q${q}-simulated.json`]).sort())
  })

  it('Save: accepted ones join Plan as Proposed with the card\'s figures, a rejection needs its reason, a decision is made once', { timeout: 300_000 }, async () => {
    const s = await state(ctx), reuse = s.suggestions.find((x) => x.code === 'reuse:UN1268')!, energy = s.suggestions.find((x) => x.code === '2.4236')!, other = [...s.suggestions].reverse().find((x) => x.saves != null && x.id !== reuse.id && x.id !== energy.id)!
    const unknown = s.suggestions.find((x) => x.saves == null)
    await expect(saveSuggestions(ctx.userId, ctx.orgId, s.run!.id, [{ suggestion: other.id, accept: false }])).rejects.toThrow(/say why you reject it/)
    if (unknown) await expect(saveSuggestions(ctx.userId, ctx.orgId, s.run!.id, [{ suggestion: unknown.id, accept: true }])).rejects.toThrow(/its \$ a year is not known/)
    await expect(saveSuggestions(ctx.userId, ctx.orgId, s.run!.id - 1, [{ suggestion: reuse.id, accept: true }])).rejects.toMatchObject({ name: 'WorkspaceConflict' })
    const site = ok(await call(ctx, 'GET', '/site')), before = await plan(ctx)
    await saveSuggestions(ctx.userId, ctx.orgId, s.run!.id, [{ suggestion: reuse.id, accept: true }, { suggestion: energy.id, accept: true }, { suggestion: other.id, accept: false, reason: 'Done last year' }])
    const after = await plan(ctx)
    const o = (after.options as any[]).find((x) => x.name === reuse.name)!, e = (after.options as any[]).find((x) => x.name === energy.name)!
    expect([o.status, o.cost, o.savesPerYear, Number(o.avoidsKgPerYear).toFixed(3)]).toEqual(['candidate', null, HAND.cc0015Solvent.saves, HAND.cc0015Solvent.kgCo2e])
    expect([e.status, e.savesPerYear, Number(e.avoidsKgPerYear).toFixed(6)]).toEqual(['candidate', energy.saves, Number(energy.kg).toFixed(6)])
    expect(o.source).toMatch(/simulated waste records.*An engineer must check it/)
    // What is thrown away is not the site's own carbon: the site's year does not fall by it.
    expect(o.effect.site.after).toBe(o.effect.site.before)
    expect(ok(await call(ctx, 'GET', '/site')).emissions).toEqual(site.emissions)
    expect(after.options.length).toBe((before.options?.length ?? 0) + 2)
    await expect(saveSuggestions(ctx.userId, ctx.orgId, s.run!.id, [{ suggestion: reuse.id, accept: false, reason: 'changed my mind' }])).rejects.toThrow(/was accepted already/)
    await workOut(ctx.userId, ctx.orgId)
    const next = (await state(ctx)).suggestions.map((x) => x.code)
    for (const c of [reuse.code, energy.code, other.code]) expect(next).not.toContain(c)
  })

  it('a list worked out from records that changed since is not saved', { timeout: 300_000 }, async () => {
    const s = await state(ctx), one = s.suggestions.find((x) => x.saves != null && x.engine!.lines.some((l) => l.resource === 'EC'))!
    await query(ctx, `UPDATE facilities SET region_code = 'CAMX' WHERE org_id = ? RETURNING 1 AS ok`, [ctx.orgId])
    expect((await state(ctx)).suggestions.find((x) => x.id === one.id)!.live).toBe(false)
    await expect(saveSuggestions(ctx.userId, ctx.orgId, s.run!.id, [{ suggestion: one.id, accept: true }])).rejects.toMatchObject({ name: 'WorkspaceConflict', message: expect.stringMatching(/your records changed since this was worked out/) })
    await query(ctx, `UPDATE facilities SET region_code = 'SRVC' WHERE org_id = ? RETURNING 1 AS ok`, [ctx.orgId])
  })

  it('not one name from the records can be sent, the awkward ones included', { timeout: 300_000 }, async () => {
    const q = (sql: string, params: unknown[]) => query(ctx, `${sql} RETURNING 1 AS ok`, params)
    await q(`INSERT INTO customers (org_id, customer_name) VALUES (?, ?)`, [ctx.orgId, 'Boeing Commercial'])
    await q(`INSERT INTO vendors (org_id, vendor_name) VALUES (?, ?)`, [ctx.orgId, 'Maria Lopez Degreasers'])
    await q(`UPDATE stock_items SET item_name = ? WHERE org_id = ? AND item_name = ?`, ['Boeing 737 bracket for J. Smith', ctx.orgId, 'Aerospace filtration, product 1'])
    await q(`UPDATE documents SET file_name = ? WHERE org_id = ? AND file_name COLLATE "C" LIKE 'CC0015-energy-records%'`, ['Boeing_bills_from_Jane-Smith_555-0100.xlsx', ctx.orgId])
    await q(`UPDATE cost_centers SET center_name = ? WHERE org_id = ? AND center_name = 'Machining'`, ['Machining cell, ask Bob Okafor', ctx.orgId])
    await q(`UPDATE facilities SET facility_name = ? WHERE org_id = ?`, ['14 Elm Street, Raleigh', ctx.orgId])
    await q(`UPDATE waste_manifest_lines SET description = ? WHERE org_id = ?`, ['UN1268, Waste petroleum distillates, spent degreasing solvent, call Priya Nair at Boeing', ctx.orgId])
    const s = await state(ctx)
    const sent = expertRequest(s.preview.exact.sent as any).messages[0].content
    for (const w of ['Boeing', 'Lopez', 'Maria', 'Smith', 'Jane', 'J. ', 'Okafor', 'Bob', 'Elm', 'Raleigh', 'Priya', 'Nair', '555', '737', 'CC0015', 'UN1268', 'SRVC', '2023', 'xlsx', 'Expert']) expect(sent, w).not.toContain(w)
    // Every name in the company's own tables, whole: none is in what goes.
    const own = [
      ...await query(ctx, `SELECT vendor_name AS n FROM vendors WHERE org_id = ? UNION SELECT customer_name FROM customers WHERE org_id = ? UNION SELECT file_name FROM documents WHERE org_id = ? UNION SELECT center_name FROM cost_centers WHERE org_id = ? UNION SELECT facility_name FROM facilities WHERE org_id = ? UNION SELECT org_name FROM organizations WHERE org_id = ? UNION SELECT item_name FROM stock_items WHERE org_id = ? AND NOT library UNION SELECT tracking_number FROM waste_manifests WHERE org_id = ? UNION SELECT bill_number FROM bills WHERE org_id = ?`, Array(9).fill(ctx.orgId)),
    ].map((r) => String(r.n)).filter((n) => n.length > 3)
    expect(own.length).toBeGreaterThan(20)
    // "Electricity" and "Natural gas" are Library names and plain words of ours too.
    expect(own.filter((n) => sent.toLowerCase().includes(n.toLowerCase()) && !/^(electricity|natural gas|assembly|machining|testing)$/i.test(n))).toEqual([])
    // The person sees the names that stay, and the request itself.
    expect(s.preview.leftOut.groups.map((g) => g.what)).toEqual(expect.arrayContaining(['Your company and sites', 'Suppliers', 'Customers', 'Files']))
    expect(JSON.parse(sent)).toEqual(JSON.parse(JSON.stringify(s.preview.exact.sent)))
  })

  it('a recorded reply makes a run that says it is recorded; the plant map never shows it; a changed request is not sent', { timeout: 300_000 }, async () => {
    const s = await state(ctx)
    let calls = 0
    const recorded = async () => { calls++; return { json: goodReply(s.preview.exact.sent as any), servedBy: RECORDED, tokensIn: 0, tokensOut: 0 } }
    await expect(askForSuggestions(ctx.userId, ctx.orgId, 'f'.repeat(64), recorded)).rejects.toMatchObject({ name: 'WorkspaceConflict' })
    expect(calls).toBe(0)
    await askForSuggestions(ctx.userId, ctx.orgId, s.preview.stamp, recorded)
    const after = await state(ctx)
    expect([after.run!.kind, after.run!.costUsd]).toEqual(['recorded', null])
    expect(after.suggestions.every((c) => c.why && c.live)).toBe(true)
    expect(await withBooks(ctx.userId, ctx.orgId, async (conn) => (await mapState(conn, ctx.orgId)).run)).toBeNull()
    // A reply the check refuses twice keeps nothing, and says why beside the list that stands.
    const now = await state(ctx)
    await expect(askForSuggestions(ctx.userId, ctx.orgId, now.preview.stamp, async () => ({ json: { picks: [], records: [] }, servedBy: RECORDED, tokensIn: 0, tokensOut: 0 }))).rejects.toThrow(/refused twice/)
    const failed = await state(ctx)
    expect([failed.run!.id, failed.failed?.why]).toEqual([after.run!.id, expect.stringMatching(/refused twice, so nothing of it is kept/)])
  })
})
