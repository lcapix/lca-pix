/**
 * C2: the 20 months and 20 chemicals worked by hand (tests/lib/t4/hand.ts), against the limits migrate-304 loads, each
 * row naming the EPA page it is read from.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { connect, rows } from './support/db'
import { generatorMonth, isAcute, kgOf, loadThresholds, triCheck, type ChemicalAmount, type Threshold } from '@/lib/site/rules'
import { MONTHS, TRI } from '../lib/t4/hand'

let conn: Awaited<ReturnType<typeof connect>>
let limits: Threshold[]
beforeAll(async () => { conn = await connect(); limits = await loadThresholds(conn as any, '2025-12-31') })
afterAll(async () => { await conn?.end() })

describe('the size a month of hazardous waste points to', () => {
  it.each(MONTHS)('$name', (m) => {
    const got = generatorMonth(m.lines.map((l) => ({ kg: kgOf(l.quantity, l.unit), codes: l.codes, residue: l.residue })), limits)
    expect(got.size).toBe(m.size)
    expect(got.rules.length).toBeGreaterThan(0)
    for (const r of got.rules) expect(r).toMatchObject({ citation: '40 CFR 260.10', sourceUrl: 'https://www.epa.gov/hwgenerators/hazardous-waste-generator-regulatory-summary' })
  })
  it('a volume with no density is not known, unless the rest already decides', () => {
    const vol = { kg: kgOf('55', 'G'), codes: ['D001'] }
    expect(vol.kg).toBeNull()
    expect(generatorMonth([vol], limits)).toMatchObject({ size: null, unknown: 1 })
    expect(generatorMonth([vol, { kg: kgOf('1200', 'K'), codes: ['D001'] }], limits).size).toBe('large')
    expect(kgOf('55', 'G', '0.8')!.toFixed(4)).toBe('166.5581')
  })
  it('a line with only a state code is left out and counted as left out; F027 is acute, F003 is not', () => {
    expect(generatorMonth([{ kg: kgOf('5000', 'K'), codes: ['NCNONE'] }], limits)).toMatchObject({ size: 'very_small', notFederal: 1 })
    expect([isAcute(['F027']), isAcute(['F003']), isAcute(['D001', 'P105'])]).toEqual([true, false, true])
  })
})

describe('the TRI limits', () => {
  it.each(TRI)('$name', (c) => {
    const amounts = ([['manufactured', c.made], ['processed', c.processed], ['otherwise_used', c.used]] as const).filter(([, v]) => v).map(([use, v]) => ({ cas: c.cas, use, quantity: v!, unit: c.unit, alloy: c.alloy }) as ChemicalAmount)
    const got = triCheck(c.cas, amounts, limits, { staffHours: c.hours ?? null, naics: c.naics ?? null })
    expect(got.report).toBe(c.over)
    if (c.why) expect(got.why).toBe(c.why)
    for (const u of got.uses) expect(u.limit.sourceUrl).toMatch(/^https:\/\/www\.epa\.gov\/.*\.pdf$/)
  })
  it('chemicals of one category are added together: MDI and HDI are both diisocyanates (TDI is listed on its own)', () => {
    const mk = (cas: string) => ({ cas, use: 'processed', quantity: '13000', unit: 'lb' }) as ChemicalAmount
    const got = triCheck('101-68-8', [mk('101-68-8'), mk('822-06-0')], limits, {})
    expect(got).toMatchObject({ cas: 'N120', report: true })
    expect(got.uses[0].amount.toFixed()).toBe('26000')
    expect(triCheck('101-68-8', [mk('101-68-8')], limits, {}).report).toBe(false)
  })
  it('EPA lists 844 chemicals and categories, and names 89 more inside a category', async () => {
    const [n] = await rows(conn, `SELECT count(DISTINCT cas_number) FILTER (WHERE counts_as IS NULL)::int AS own, count(DISTINCT cas_number) FILTER (WHERE counts_as IS NOT NULL)::int AS inside FROM regulatory_thresholds WHERE program = 'tri'`)
    expect(n).toEqual({ own: 844, inside: 89 })
  })
})
