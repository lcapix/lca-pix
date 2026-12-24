/**
 * T4, C3 by the customer's own path: two sites on two grids, each one's bill log dropped on Records and filed to the site
 * the person names; the sites add up to the company and neither shows the other's. The hand answers are TWO_SITES
 * (tests/lib/t4/hand.ts); the logs are made up here and say so.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import { beforeAll, describe, expect, it } from 'vitest'
import { company, query, request, type Company } from './support'
import { buildCC0015, call, CORPUS, ok, onMap } from './cc0015'
import { withBooks } from '@/lib/ledger/books'
import { confirmProposals, poolsState, setPlaceCapacity } from '@/lib/plant/pools-state'
import { TWO_SITES as H } from '../lib/t4/hand'

let co: Company, north = 0, south = 0
const months = Array.from({ length: 12 }, (_, i) => i + 1), two = (n: number) => String(n).padStart(2, '0')
const log = (name: string, kwh: number[]) => ({ name, buf: Buffer.from(['Bill Date,Service Start,Service End,Usage (kWh),Total Amount ($),Notes',
  ...months.map((m, i) => `2024-${two(m)}-28,2024-${two(m)}-01,2024-${two(m)}-${new Date(2024, m, 0).getDate()},${kwh[i]},1000.00,made-up data for a test`)].join('\n')) })
const file = async (f: { name: string; buf: Buffer }) => {
  const id = (ok(await request(co, { method: 'POST', path: ['files'], file: f } as any)) as any).file?.id ?? (ok(await call(co, 'GET', '/files')).files as any[]).find((x) => x.name === f.name).id
  const one = ok(await call(co, 'GET', `/files/${id}`))
  if (one.result.asked.length) ok(await call(co, 'POST', `/files/${id}/answers`, { answers: Object.fromEntries(one.result.asked.map((q: any) => [q.code, q.code === 'confirm_columns' || !/density/.test(q.text) ? q.proposed : '0.78'])) }))
  return id
}
const near = (a: string | number, b: string) => expect(new Decimal(a).minus(b).abs().lte('0.01'), `${a} against ${b}`).toBe(true)

beforeAll(async () => {
  co = await company('t4 two sites')
  for (const [name, region] of [['North', 'RFCW'], ['South', 'SRVC']]) await query(co, `INSERT INTO facilities (org_id, facility_name, region_code) VALUES (?, ?, ?)`, [co.orgId, name, region])
  const f = await query(co, `SELECT facility_id, facility_name FROM facilities WHERE org_id = ? ORDER BY facility_id`, [co.orgId])
  ;[north, south] = f.map((x) => Number(x.facility_id))
})

describe('two sites, by Records', () => {
  it('a bill log asks which site it is for, and goes there', async () => {
    const n = await file(log('north-plant-electricity-bills-2024-as-exported.csv', months.map(() => 10000))), s = await file(log('south.csv', [...Array(11).fill(6500), 8500]))
    const meter = { meter: { service_kind: 'electricity', unit: 'kWh' }, vendorUnnamed: true }
    const asked = await call(co, 'POST', `/files/${n}/post`, meter)
    expect([asked.status, (asked.json as any).error]).toEqual([400, 'say which site the file is for'])
    // A site of nobody's, or another company's, is refused the same way.
    expect((await call(co, 'POST', `/files/${n}/post`, { ...meter, facilityId: 999999 })).status).toBe(400)
    expect(ok(await call(co, 'POST', `/files/${n}/post`, { ...meter, facilityId: north })).posted.posted).toBe(12)
    expect(ok(await call(co, 'POST', `/files/${s}/post`, { ...meter, facilityId: south })).posted.posted).toBe(12)
    const m = await query(co, `SELECT facility_id, count(*)::int AS n FROM meters WHERE org_id = ? GROUP BY facility_id ORDER BY facility_id`, [co.orgId])
    expect(m.map((x) => [Number(x.facility_id), Number(x.n)])).toEqual([[north, 1], [south, 1]])
  })
  it('each site at its own grid, and the two are the company', async () => {
    const of = async (site?: number) => { const out = ok(await request(co, { method: 'GET', path: ['site'], query: { year: '2024', ...(site ? { site: String(site) } : {}) } } as any)); return out }
    // The screen's figures, to a tenth of a kg: 49,855.988, 21,520.345 and 71,376.334 by hand.
    const all12 = await of(), cover = (all12.check.findings as any[]).filter((f) => f.check === 'days').map((f) => f.short).sort()
    expect(cover).toEqual(['electricity bills at North cover 2024', 'electricity bills at South cover 2024'])
    expect([await of(north), await of(south), all12].map((x) => x.emissions.scope2LocationKg)).toEqual(['49856.0', '21520.3', '71376.3'])
    // To the gram, from what was posted: twelve postings each rounded, so within 0.01 kg of the hand answer.
    const { facilityInventory } = await import('@/lib/carbon/emissions'), { connect } = await import('../db/support/db')
    const conn = await connect()
    try {
      const inv = async (id?: number) => String(((await facilityInventory(conn as any, co.orgId, { from: '2024-01-01', to: '2024-12-31', ...(id ? { facility_id: id } : {}) } as any)) as any).scope_2_location_based.kg_co2e)
      const [n, s, all] = [await inv(north), await inv(south), await inv()]
      near(n, H.north.scope2); near(s, H.south.scope2); near(all, H.company.scope2)
      expect(new Decimal(n).plus(s).eq(all)).toBe(true)
    } finally { await conn.end() }
  })
  it('a manifest goes to the site named, and only that site has waste', async () => {
    const name = 'CC0015-waste-manifest-2023-Q1-simulated.json'
    const id = await file({ name, buf: readFileSync(path.join(CORPUS, 'base-plant-cc0015', name)) })
    expect((await call(co, 'POST', `/files/${id}/post`, {})).status).toBe(400)
    ok(await call(co, 'POST', `/files/${id}/post`, { facilityId: south }))
    expect((await query(co, `SELECT facility_id FROM waste_manifests WHERE org_id = ?`, [co.orgId])).map((x) => Number(x.facility_id))).toEqual([south])
    // 495 gallons x 3.785411784 x 0.78 kg a litre = 1,461.5475 kg in March: over 1,000 kg, and the screen says it is simulated.
    const { wasteChecks } = await import('@/lib/site/waste'), { connect } = await import('../db/support/db')
    const conn = await connect()
    try {
      const at = (facilityId: number) => wasteChecks(conn as any, co.orgId, { year: 2023, facilityId })
      const [n, s] = [await at(north), await at(south)]
      expect([n!.months.length, n!.simulated]).toEqual([0, false])
      expect([s!.months.map((m) => [m.month, m.size, new Decimal(m.hazardousKg).toFixed(2)]), s!.simulated]).toEqual([[['2023-03', 'large', '1461.55']], true])
    } finally { await conn.end() }
  })
})

/**
 * A second site must not move the first one's costs. CC0015's year (simulated accounts, tagged) lands by R5a's hand work
 * as $9,107,173.71 in the products, $4,326,829.43 unused and $12,701,878.79 of materials, nothing left. A second site with
 * one bill of $1,000.00 and nothing made there: its $1,000.00 reaches no product, and is the same $1,000.00 the accounts'
 * energy lines do not hold, so the two cancel and the four figures stay as they were.
 */
describe("a second site leaves the first one's costs where they were", () => {
  const land = (l: any) => l.landings.map((x: any) => x.amount)
  it('the overhead stays with the one site that makes the products', { timeout: 300_000 }, async () => {
    const ctx = await company('t4 second site costs'), DIR = path.join(CORPUS, 'base-plant-cc0015')
    await buildCC0015(ctx)
    const names = ['CC0015-profit-and-loss-simulated.xlsx', 'CC0015-payroll-simulated.xlsx']
    for (const name of names) ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(path.join(DIR, name)), name } } as any))
    const confirm = async (starts: string) => {
      const f = (ok(await call(ctx, 'GET', '/files')).files as any[]).find((x) => x.name.startsWith(starts)), one = ok(await call(ctx, 'GET', `/files/${f.id}`))
      if (one.result.asked.length) ok(await call(ctx, 'POST', `/files/${f.id}/answers`, { answers: Object.fromEntries(one.result.asked.map((q: any) => [q.code, q.proposed])) }))
      return f.id
    }
    for (const n of names) await confirm(n)
    const before = await withBooks(ctx.userId, ctx.orgId, (conn) => poolsState(conn, ctx.orgId))
    for (const f of before.files) await onMap(ctx, (conn) => confirmProposals(conn, ctx.orgId, ctx.userId, f.documentId))
    for (const p of before.proposals) await onMap(ctx, (conn) => setPlaceCapacity(conn, ctx.orgId, ctx.userId, Number(p.placeId), p.hours, p.source))
    const hand = ['9107173.71', '4326829.43', '12701878.79', '0.00']
    expect(land(ok(await call(ctx, 'GET', '/site')).ledger)).toEqual(hand)

    await query(ctx, `INSERT INTO facilities (org_id, facility_name, region_code) VALUES (?, 'Second site', 'RFCW')`, [ctx.orgId])
    const [{ facility_id: second }] = await query(ctx, `SELECT facility_id FROM facilities WHERE org_id = ? AND facility_name = 'Second site'`, [ctx.orgId])
    ok(await request(ctx, { method: 'POST', path: ['files'], file: { name: 'second.csv', buf: Buffer.from('Bill Date,Service Start,Service End,Usage (kWh),Total Amount ($),Notes\n2023-01-28,2023-01-01,2023-01-31,10000,1000.00,made-up data for a test') } } as any))
    const id = await confirm('second.csv')
    ok(await call(ctx, 'POST', `/files/${id}/post`, { facilityId: Number(second), meter: { service_kind: 'electricity', unit: 'kWh' }, vendorUnnamed: true }))
    expect(land(ok(await call(ctx, 'GET', '/site')).ledger)).toEqual(hand)
  })
})
