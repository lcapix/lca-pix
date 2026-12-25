/**
 * T1 (S2, S3; migrate-295, 296) through the workspace's own requests: a forecast is kept when bills are put in the books,
 * once, never changed; the next bill is set against the one kept before it; an answer is a version of its own; another
 * company sees none of it. The bills are simulated and say so in their own rows.
 */
import { describe, expect, it } from 'vitest'
import { company, query, request, type Company } from '../journeys/support'
import { daysInMonth } from '@/lib/forecast/changes'

const HEAD = 'development_name,borough,account_name,location,meter_amr,meter_scope,tds,edp,rc_code,funding_source,amp,vendor_name,umis_bill_id,revenue_month,service_start_date,service_end_date,days,meter_number,estimated,current_charges,rate_class,bill_analyzed,consumption_kwh,kwh_charges,consumption_kw,kw_charges,other_charges'
const iso = (t: number, d = 1) => `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}T00:00:00.000`
/** One bill a calendar month (end date not counted, as the issuer's are), `kwh` a day at $0.20. */
const file = (from: number, n: number, kwh: (t: number) => number) => Buffer.from([HEAD, ...Array.from({ length: n }, (_, i) => {
  const t = from + i, days = daysInMonth(Math.floor(t / 12), (t % 12) + 1), q = kwh(t) * days, usd = (q * 0.2).toFixed(2)
  return ['SIMULATED', 'NONE', 'SIMULATED', 'BLD 01', 'NONE', 'BLD 01', '1', '1', 'X', 'NONE', 'X', 'Simulated utility', `S${t}`, iso(t).slice(0, 7), iso(t), iso(t + 1), days, '1', 'N', usd, 'X', 'Yes', q, usd, 0, 0, 0].join(',')
})].join('\n') + '\n')
const ok = (r: { status: number; json?: unknown }) => { expect(r.status, JSON.stringify(r.json)).toBe(200); return r.json as any }
async function put(co: Company, name: string, buf: Buffer) {
  const id = ok(await request(co, { method: 'POST', path: ['files'], file: { buf, name } })).file.id
  const q = ok(await request(co, { method: 'GET', path: ['files', id] })).result.asked.find((x: any) => x.code === 'confirm_columns')
  if (q) ok(await request(co, { method: 'POST', path: ['files', id, 'answers'], body: { answers: { confirm_columns: q.proposed } } }))
  return ok(await request(co, { method: 'POST', path: ['files', id, 'post'], body: { meter: { service_kind: 'electricity', unit: 'kWh' } } }))
}
const get = async (co: Company, p: string, asOf = '2026-01-10') => ok(await request(co, { method: 'GET', path: [p], query: { asOf } }))
const T = (y: number, m: number) => y * 12 + m - 1

describe('a kept forecast and the bill after it', () => {
  it('keeps one before the next bill, sets the bill against it, and keeps each answer', async () => {
    const co = await company('T1 bills'), other = await company('T1 other')
    await put(co, 'simulated-first.csv', file(T(2022, 10), 36, () => 100))
    const runs = () => query(co, `SELECT run_id, bills_count, months_billed, first_month::text AS first, amount::text AS amount, amount_low IS NOT NULL AS ranged FROM forecast_runs WHERE org_id = ? ORDER BY run_id`, [co.orgId])
    expect(await runs()).toMatchObject([{ bills_count: 36, months_billed: 36, first: '2025-10-01', amount: '7300.000000000', ranged: 0 }])
    expect((await query(co, `SELECT count(*)::int AS n FROM forecast_run_months WHERE org_id = ?`, [co.orgId]))[0].n).toBe(12)

    // October to December 2025, 40% up: three months, each against the forecast kept before them.
    await put(co, 'simulated-next.csv', file(T(2025, 10), 3, () => 140))
    expect(await runs()).toHaveLength(2)
    const home = await get(co, 'home')
    expect(home.bills).toHaveLength(1)
    // By hand: 31 days x 100 x $0.20 = $620.00 expected; 31 x 140 x $0.20 = $868.00; the price did not move.
    expect(home.bills[0]).toMatchObject({ expected: '620.00', actual: '868.00', gap: '248.00', price: '0.00', units: null, rest: '248.00', ask: 'above', answer: null })
    expect(home.bills[0].basis).toMatch(/^Expected is the forecast kept on/)
    expect(home.missing.some((m: any) => /late/.test(m.what))).toBe(false)
    expect((await get(co, 'home', '2026-03-20')).missing.filter((m: any) => /late/.test(m.what))).toMatchObject([{ what: 'electricity bill is late', where: '/w/records' }])

    const f = await get(co, 'forecast')
    expect(f.past.slice(0, 4).map((p: any) => [p.forecast, p.actual, /^kept/.test(p.basis)])).toEqual([['620.00', '868.00', true], ['600.00', '840.00', true], ['620.00', '868.00', true], ['600.00', '600.00', false]])
    expect(JSON.stringify(await get(co, 'forecast'))).toBe(JSON.stringify(f))
    expect([f.next.from, f.next.to, f.next.low, f.next.noRange]).toEqual(['Jan 2026', 'Dec 2026', null, 'Last year carried forward. No range is shown yet: outside housing, the range has not passed its test.'])

    const say = (body: any, c = co) => request(c, { method: 'POST', path: ['home', 'bill'], body, query: { asOf: '2026-01-10' } })
    const bill = home.bills[0].bill
    expect((await say({ bill, answer: 'other' })).status).toBe(400)
    expect((await say({ bill, answer: 'new_machine' }, other)).status).toBe(400)
    ok(await say({ bill, answer: 'new_machine' }))
    expect(ok(await say({ bill, answer: 'other', note: 'A second shift' })).bills[0].answer).toMatchObject({ answer: 'other', note: 'A second shift' })
    expect(await query(co, `SELECT answer, rest_part::text AS rest, run_id IS NOT NULL AS kept, ended_at IS NULL AS current FROM bill_checks WHERE org_id = ? ORDER BY check_id`, [co.orgId]))
      .toEqual([{ answer: 'new_machine', rest: '248.00', kept: 1, current: 0 }, { answer: 'other', rest: '248.00', kept: 1, current: 1 }])
  }, 120_000)

  it('adds two physical meters kept as one, never averages them, and does not set one of their bills against both', async () => {
    const co = await company('T1 two meters')
    await put(co, 'simulated-a.csv', file(T(2024, 1), 24, () => 100))
    // The same months again with other bill numbers, 40 a day: 140 a day in all, 365 x 140 x $0.20 = $10,220.00 a year.
    const second = Buffer.from(file(T(2024, 1), 24, () => 40).toString().replace(/,S(\d+),/g, ',Q$1,').replace(/BLD 01/g, 'BLD 02'))
    await put(co, 'simulated-b.csv', second)
    const f = await get(co, 'forecast')
    expect(f.next.cost).toBe('10220.00')
    expect(f.past).toEqual([])
    expect((await get(co, 'home')).bills[0]).toMatchObject({ expected: null, why: 'Another bill covers some of the same days, so this one alone cannot be set against the forecast of the whole.' })
  }, 120_000)

  it('gives a figure and no range under two years of bills', async () => {
    const co = await company('T1 short')
    await put(co, 'simulated-short.csv', file(T(2025, 1), 12, () => 100))
    const f = await get(co, 'forecast')
    expect(f.next).toMatchObject({ cost: '7300.00', low: null, high: null, noRange: 'Last year carried forward. A range needs two years of bills; you have 12 months.' })
    expect((await get(co, 'home')).bills[0]).toMatchObject({ expected: null, why: 'There is no bill from a year before to compare it with.' })
  }, 120_000)
})
