/**
 * R6.14 item 5 (doc 14, approved 2026-12-10): odd files. Each variant in corpus/base-plant-cc0015-odd/ is one of CC0015's
 * own files made messy by transformation only (scripts/corpus/cc0015-odd-files.mjs; no new data), with the reading its
 * parent gives beside it (<file>.expected.json, worked out from the parent's cells). Each is dropped on an empty company
 * through Records' own path (POST /files; a workbook read a tab at a time), its columns confirmed as proposed, and:
 *
 *   same:   it reads to its parent's numbers: the lines, the totals to the cent, the energy to the kWh and MMBtu (bills
 *           posted, so the books' own conversion of MWh and therms is what is checked), the parts to the kg (lb through
 *           lib/units, as the engine converts them);
 *   reason: Records says in plain words what it could not read and asks the one question that settles it, keeps every
 *           row, and reads every number it does read as the parent does.
 *
 * The purchases ledger's no-price line is kept and asked by the purchases region (lib/intake/read.ts readPurchases); the
 * amount given back is the parent's own, and the item's price then follows from the lines as the hand work prices it.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { company, query, request, type Company } from './support'
import { call, CORPUS, ok } from './cc0015'
import { convertQuantity } from '@/lib/units'
import { purchasedItems } from '@/lib/items/purchase-lines'

const DIR = path.join(CORPUS, 'base-plant-cc0015-odd')
const PARENTS = path.join(CORPUS, 'base-plant-cc0015')
type Sidecar = { file: string; parent: string; sheet: string; variant: string; cases: string[]; what: string; outcome: 'same' | 'reason'; reading: any; reason?: { words: string[]; asked: boolean; notSaid: string }; totalRow?: Record<string, number>; region?: string }
const VARIANTS: Sidecar[] = readdirSync(DIR).filter((f) => f.endsWith('.expected.json')).sort().map((f) => JSON.parse(readFileSync(path.join(DIR, f), 'utf8')))
const SITE_REGION = 'SRVC' // CC0015 is in North Carolina (ITAC ASSESS row 2561); as tests/journeys/cc0015.ts sets it.
const TYPED = 'typed for the odd-files check (R6.14 item 5)'

/** Drop a variant, confirm each read file's columns as proposed (only that), and return each tab's (or the file's) state. */
async function dropAndRead(ctx: Company, name: string, dir = DIR): Promise<Record<string, { id: string; result: any; stage: string; said: string }>> {
  ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(path.join(dir, name)), name } }))
  const files = (ok(await call(ctx, 'GET', '/files')).files as any[]).filter((f) => f.name === name || f.name.startsWith(`${name} › `))
  for (const f of files) {
    const q = ok(await call(ctx, 'GET', `/files/${f.id}`)).result.asked.find((x: any) => x.code === 'confirm_columns')
    if (q) ok(await call(ctx, 'POST', `/files/${f.id}/answers`, { answers: { confirm_columns: q.proposed } }))
  }
  // Read once every tab is confirmed: a check across a workbook's tabs runs when the last of them is.
  const out: Record<string, { id: string; result: any; stage: string; said: string }> = {}
  for (const f of files) {
    const one = ok(await call(ctx, 'GET', `/files/${f.id}`))
    if (one.result.kind.value === 'workbook') continue
    const tab = f.name === name ? '' : f.name.slice(name.length + 3).replace(/\.csv$/i, '')
    out[tab] = { id: f.id, result: one.result, stage: one.file.stage, said: one.file.stageSaid }
  }
  return out
}

/** Every question and flag the person is shown about a file, as one text. */
const shown = (r: any) => [...r.asked.map((q: any) => `${q.text} ${q.reason}`), ...r.read.flags.map((f: any) => f.text)].join(' | ')

/** The bills a log posts, as the books keep them: their total, and each service's energy in the unit its factor counts. */
async function postBills(ctx: Company, id: string) {
  const posted = ok(await call(ctx, 'POST', `/files/${id}/post`, { vendor: `Utility (${TYPED})` })).posted
  const [bills] = await query(ctx, `SELECT count(*)::int AS n, COALESCE(sum(total), 0)::text AS total FROM bills WHERE org_id = ? AND NOT is_void`, [ctx.orgId])
  const energy = await query(ctx, `SELECT activity, unit, sum(quantity)::text AS q FROM emission_postings WHERE org_id = ? AND reversed_by_run_id IS NULL GROUP BY activity, unit ORDER BY activity`, [ctx.orgId])
  // To 0.001 of the unit: a year's bill is split into months and each month kept to 6 places, so 83,270 therms post as
  // 8,327.000004 MMBtu against the record's 8,327 (run of 2026-12-10); "to the kWh" is the bar.
  return { posted, total: Number(bills.total), energy: Object.fromEntries(energy.map((e) => [e.activity, { [e.unit]: Math.round(Number(e.q) * 1e3) / 1e3 }])) }
}

/** The reading checked against the parent's, kind by kind. */
async function expectReading(ctx: Company, label: string, got: { id: string; result: any }, want: any) {
  const r = got.result
  expect(r.kind.value, `${label}: kind`).toBe(want.kind)
  expect(r.read.lines.length, `${label}: lines`).toBe(want.lines)
  const lines = r.read.lines.map((l: any) => l.fields)
  if (want.kind === 'utility_bill') {
    expect(r.read.totals.amount, `${label}: amount`).toBe(want.totals.amount)
    // The energy as the books count it: the bills posted, MWh and therms turned into kWh and MMBtu by the books' own rule.
    ok(await call(ctx, 'POST', '/site/facility', { region_code: SITE_REGION }))
    const p = await postBills(ctx, got.id)
    expect(p.total, `${label}: the bills posted`).toBeCloseTo(want.totals.amount, 2)
    expect(p.energy, `${label}: energy posted`).toEqual(Object.fromEntries(Object.entries(want.energy as Record<string, Record<string, number>>).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).filter(([u]) => u !== 'amount'))])))
  } else if (want.kind === 'production_log') {
    expect(r.read.totals.units, `${label}: units`).toBe(want.totals.units)
    expect(Object.fromEntries(lines.map((l: any) => [l.product, l.quantity])), `${label}: products`).toEqual(want.products)
  } else if (want.kind === 'routing') {
    expect(r.read.totals.minutes, `${label}: minutes`).toBe(want.totals.minutes)
    expect(lines.map((l: any) => [l.product, l.sequence, l.work_centre, l.operation, l.minutes]), `${label}: steps`).toEqual(want.steps)
  } else if (want.kind === 'bom') {
    // Each part's kg a piece: a line in lb is turned into kg by lib/units (the engine's own conversion).
    const kg = lines.map((l: any) => {
      const c = convertQuantity(Number(l.quantity), String(l.unit), 'kg')
      expect(c, `${label}: ${l.component} in ${l.unit}`).not.toBeNull()
      return [l.product, l.component, c!.quantity, l.operation]
    })
    expect(kg.length).toBe(want.kgPerPiece.length)
    want.kgPerPiece.forEach((w: any[], i: number) => {
      expect([kg[i][0], kg[i][1], kg[i][3]], `${label}: part ${i + 1}`).toEqual([w[0], w[1], w[3]])
      expect(Math.abs(Number(kg[i][2]) - w[2]), `${label}: ${w[1]} kg a piece (${kg[i][2]} against ${w[2]})`).toBeLessThan(1e-6)
    })
  } else if (want.kind === 'payroll_summary') {
    expect(r.read.totals, `${label}: totals`).toEqual(want.totals)
  } else if (want.kind === 'spend_by_account') {
    expect(r.read.totals.amount, `${label}: amount`).toBe(want.totals.amount)
    expect(Object.fromEntries(lines.map((l: any) => [l.account, l.amount])), `${label}: accounts`).toEqual(want.accounts)
  } else if (want.kind === 'asset_list') {
    expect([r.read.totals.depreciation, r.read.totals.basis], `${label}: depreciation and basis`).toEqual([want.totals.depreciation, want.totals.basis])
    if (want.placed) expect(Object.fromEntries(lines.map((l: any) => [l.description, l.placed])), `${label}: placed in service`).toEqual(want.placed)
  } else if (want.kind === 'purchases') {
    expect(r.read.totals.amount, `${label}: amount`).toBe(want.totals.amount)
  } else if (want.kind === 'recommendations') {
    expect(r.read.totals.cost, `${label}: cost`).toBe(want.totals.cost)
  } else throw new Error(`${label}: no check for ${want.kind}`)
}

describe('R6.14 item 5: odd files read to the same numbers, or say plainly what they could not read', () => {
  it('the corpus holds every case the plan names', () => {
    const cases = new Set(VARIANTS.flatMap((v) => v.cases))
    for (const c of ['columns renamed and reordered', 'kWh written as MWh', 'gas written as therms', 'kg written as lb', 'a missing month', 'blank rows', 'a total row',
      'CSV in place of xlsx', 'a product with no routing', 'a part with no price', 'a machine with no hours', 'an extra header row', 'a merged title cell', 'a date written as text',
      'thousands separators and currency signs']) expect(cases.has(c), c).toBe(true)
    expect(VARIANTS.length).toBe(31)
  })

  for (const v of VARIANTS.filter((x) => x.outcome === 'same')) {
    it(`same: ${v.file} (${v.cases.join('; ')})`, { timeout: 120_000 }, async () => {
      const ctx = await company(`Odd ${v.variant}`)
      const read = await dropAndRead(ctx, v.file)
      const tabs = v.reading.tabs ? Object.entries(v.reading.tabs as Record<string, any>) : [['', v.reading] as [string, any]]
      expect(Object.keys(read).sort(), v.file).toEqual(tabs.map(([t]) => t).sort())
      for (const [tab, want] of tabs) {
        const got = read[tab]
        expect([got.result.status, got.result.asked.map((q: any) => q.code)], `${v.file} ${tab}`).toEqual(['stated', []])
        await expectReading(ctx, `${v.file}${tab ? ` › ${tab}` : ''}`, got, want)
      }
      // Nothing flagged that the parent is not: the parent dropped too (after; read, never posted) flags the same. The
      // energy record and the production log give their fiscal year and no dates, and both say so (year_no_dates).
      const parent = await dropAndRead(ctx, v.parent, PARENTS)
      for (const [tab] of tabs) {
        const p = parent[tab] ?? parent[v.sheet] ?? parent['']
        expect(p, `${v.parent}: its ${tab || v.sheet} reading`).toBeTruthy()
        expect([read[tab].result.read.flags.map((f: any) => f.code), p.result.read.lines.length], `${v.file} ${tab}: flags and lines, against ${v.parent}`).toEqual([p.result.read.flags.map((f: any) => f.code), read[tab].result.read.lines.length])
      }
      // A total row is checked against the lines and said, never counted.
      if (v.totalRow) expect(read[''].result.read.notes?.join(' '), v.file).toMatch(/total row.*not counted/)
    })
  }

  it('reason: a missing month is named and asked; the other bills read as the parent, and once answered the year counts the bills the file gives', { timeout: 120_000 }, async () => {
    const v = VARIANTS.find((x) => x.variant === 'missing-month')!
    const ctx = await company('Odd missing month')
    const got = (await dropAndRead(ctx, v.file))['']
    const r = got.result
    expect(r.asked.map((q: any) => q.code)).toEqual(['missing_months:electricity:2023-06'])
    expect(r.asked[0].text).toBe('No electricity bill covers June 2023: the bills either side end on 31 May 2023 and start on 1 July 2023. Is there a bill for June 2023 to add, or was nothing billed then?')
    for (const w of v.reason!.words) expect(shown(r), w).toContain(w)
    expect([got.stage, got.said]).toEqual(['needs you', '1 question to answer'])
    expect(r.read.lines.length).toBe(v.reading.lines)
    expect(r.read.totals.amount).toBe(v.reading.totals.amount)
    // Answered: the question settles, the answer is noted, and the 23 bills post to the parent's numbers less June's.
    const answered = ok(await call(ctx, 'POST', `/files/${got.id}/answers`, { answers: { 'missing_months:electricity:2023-06': `missing from this file (${TYPED})` } })).result
    expect(answered.asked).toEqual([])
    expect(answered.read.notes.join(' ')).toContain('No bill in the file for June 2023; asked, and the person said: "missing from this file')
    await expectReading(ctx, v.file, { id: got.id, result: answered }, v.reading)
  })

  it('reason: a product with no routing is named and asked on the Routing tab; the tabs read as the parent, and the answer is kept', { timeout: 120_000 }, async () => {
    const v = VARIANTS.find((x) => x.variant === 'no-routing')!
    const ctx = await company('Odd no routing')
    const read = await dropAndRead(ctx, v.file)
    const routing = read.Routing, parts = read.Parts
    expect(routing.result.asked.map((q: any) => q.code)).toEqual(['no_routing:Aerospace filtration, product 2'])
    expect(routing.result.asked[0].text).toBe('Aerospace filtration, product 2 has parts on the Parts tab and no routing: no step on the Routing tab names it. Are its steps missing from this tab, or is it bought in finished?')
    for (const w of v.reason!.words) expect(shown(routing.result), w).toContain(w)
    expect(parts.result.asked).toEqual([])
    await expectReading(ctx, `${v.file} › Routing`, routing, v.reading.tabs.Routing)
    await expectReading(ctx, `${v.file} › Parts`, parts, v.reading.tabs.Parts)
    expect([routing.stage, routing.said]).toEqual(['needs you', '1 question to answer'])
    const answered = ok(await call(ctx, 'POST', `/files/${routing.id}/answers`, { answers: { 'no_routing:Aerospace filtration, product 2': `bought in finished (${TYPED})` } })).result
    expect(answered.asked).toEqual([])
    expect(answered.read.notes.join(' ')).toContain('Aerospace filtration, product 2 has no routing on this tab; asked, and the person said: "bought in finished')
    expect(answered.read.lines.length).toBe(v.reading.tabs.Routing.lines)
  })

  it('reason: a machine with no share of its hours is asked it (its peers\' share shown, not taken); every asset reads as the parent', { timeout: 120_000 }, async () => {
    const v = VARIANTS.find((x) => x.variant === 'machine-no-hours')!
    const ctx = await company('Odd machine no hours')
    const got = (await dropAndRead(ctx, v.file))['']
    const r = got.result
    const code = 'hours_share:UMC-3 Haas UMC-750 5-axis machining centre'
    expect(r.asked.map((q: any) => [q.code, q.proposed])).toEqual([[code, '1/22']])
    for (const w of v.reason!.words) expect(shown(r), w).toContain(w)
    await expectReading(ctx, v.file, got, v.reading)
    const umc3 = (x: any) => x.read.lines.find((l: any) => l.fields.description === 'UMC-3 Haas UMC-750 5-axis machining centre').fields
    expect(umc3(r).hours_share).toBeUndefined()
    const answered = ok(await call(ctx, 'POST', `/files/${got.id}/answers`, { answers: { [code]: '1/22' } })).result
    expect([answered.asked, umc3(answered).hours_share]).toEqual([[], '1/22'])
  })

  it('reason: an asset with no cost stays a line with its depreciation; its cost is asked and, given, counted', { timeout: 120_000 }, async () => {
    const v = VARIANTS.find((x) => x.variant === 'no-cost')!
    const ctx = await company('Odd no cost')
    const got = (await dropAndRead(ctx, v.file))['']
    const r = got.result
    const code = 'basis:UMC-3 Haas UMC-750 5-axis machining centre'
    expect(r.asked.map((q: any) => q.code)).toEqual([code])
    for (const w of v.reason!.words) expect(shown(r), w).toContain(w)
    await expectReading(ctx, v.file, got, v.reading)
    // The parent's cost, typed back: the list's basis comes to the parent's total, to the cent.
    const answered = ok(await call(ctx, 'POST', `/files/${got.id}/answers`, { answers: { [code]: '193,000.57' } })).result
    expect([answered.asked, answered.read.totals.basis, answered.read.flags]).toEqual([[], 6702265.21, []])
  })

  it('reason: a part with no price is kept and asked; given, its line counts and its item is priced from it', { timeout: 120_000 }, async () => {
    const v = VARIANTS.find((x) => x.variant === 'part-no-price')!
    const ctx = await company('Odd part no price')
    const got = (await dropAndRead(ctx, v.file))['']
    const r = got.result
    for (const w of v.reason!.words) expect(shown(r), w).toContain(w)
    expect(r.read.lines.length).toBe(v.reading.lines)
    // Kept, in no dollar total and no price until it is answered: the lines come to the file's own Total row.
    expect(r.read.totals.amount).toBe(v.reading.totals.amount)
    const kept = r.read.lines.find((l: any) => l.ref.endsWith(' row 118'))
    expect([kept.fields.item, kept.fields.quantity, kept.fields.unit, 'amount' in kept.fields]).toEqual(['Corrugated box', 836, 'kg', false])
    expect(r.asked.length).toBe(1)
    const q = r.asked[0]
    expect([q.text, q.covers, q.proposed]).toEqual(['Row 118, Corrugated box, 836 kg, has no amount. What did it cost, or was it free?', [`${v.file} row 118`], ''])
    expect(purchasedItems(r.read.lines, 2023).find((i) => i.name === 'Corrugated box')!.rows).not.toContain(118)
    // The parent's amount for the row, typed back (1999.8, as the sidecar says): the lines come to the parent's, and the
    // box is priced from all twelve of its lines, as the hand work prices it from the parent.
    const hand = JSON.parse(readFileSync(path.join(CORPUS, '..', 'research', 'v2', 'redesign', 'answer-sets', 'purchases', 'purchases-hand.out.json'), 'utf8'))
    const answered = ok(await call(ctx, 'POST', `/files/${got.id}/answers`, { answers: { [q.code]: '1,999.80' } })).result
    expect([answered.asked, answered.read.totals.amount, answered.read.flags]).toEqual([[], Number(hand.total), []])
    const box = purchasedItems(answered.read.lines, 2023).find((i) => i.name === 'Corrugated box')!
    const handBox = hand.priced.find((p: any) => p.item === 'Corrugated box')
    expect([box.price, box.quantity, box.amount, box.given]).toEqual([handBox.price, String(handBox.quantity), handBox.amount, [118]])
    expect(answered.read.notes.at(-1)).toBe('Row 118, Corrugated box, cost 1,999.80, as the person gave it (the file left its amount blank): the lines now come to 12,701,878.79')
  })
})
