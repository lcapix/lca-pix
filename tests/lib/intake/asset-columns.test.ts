/**
 * Plan item 2 (doc 14 version of 2026-12-10): a fixed-asset list's optional columns (where each machine sits, its power,
 * its maintenance plan) are read as written when the list has them, and a list without them reads exactly as before.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { profile, toTable } from '@/lib/intake/table'
import { proposeKind, proposeRoles } from '@/lib/intake/rules'
import { readAssets } from '@/lib/intake/read'

const read = (buf: Buffer, name: string) => {
  const t = toTable(buf, name)
  const ps = profile(t)
  const kind = proposeKind(t, ps)
  const roles = proposeRoles(t, ps, kind.value)
  return { kind: kind.value, roles: Object.fromEntries(Object.entries(roles).map(([h, p]) => [h, p.value])), r: readAssets(t, roles, name) }
}

// IRS Publication 946's worked examples, as tests/lib/intake/spend.test.ts reads them: Form 4562's columns only.
const PUB946 = [
  'Description of property,Date placed in service,Cost or other basis,Recovery period,Method,Convention,Depreciation deduction',
  'Office furniture,2025-08-11,10000,7,200DB,HY,1429',
  'Property with a 5-year recovery period,2025-02-01,1000,5,200DB,HY,200',
  'Nonresidential real property (building),2025-01-01,100000,39,SL,MM,2456',
  'Safe,2025-01-01,4000,7,200DB,MQ,1000',
].join('\n')

describe('a fixed-asset list without the optional columns', () => {
  it('reads as before: the same seven roles, the same fields on each line, $5,085 for the year', () => {
    const { kind, roles, r } = read(Buffer.from(PUB946, 'utf8'), 'assets.csv')
    expect(kind).toBe('asset_list')
    expect(roles).toEqual({
      'Description of property': 'description', 'Date placed in service': 'placed', 'Cost or other basis': 'basis', 'Recovery period': 'recovery',
      Method: 'method', Convention: 'convention', 'Depreciation deduction': 'depreciation',
    })
    expect(r.lines.map((l) => Object.keys(l.fields).sort())).toEqual(Array(4).fill(['amount', 'basis', 'convention', 'depreciation', 'description', 'method', 'placed', 'recovery']))
    expect(r.lines[0].fields).toEqual({ description: 'Office furniture', basis: 10000, depreciation: 1429, amount: 1429, placed: '2025-08-11', recovery: '7', method: '200DB', convention: 'HY' })
    expect([r.totals.depreciation, r.totals.basis, r.flags]).toEqual([5085, 115000, []])
  })
})

describe('a fixed-asset list with the optional columns', () => {
  const CSV = [
    "Description of property,Location,Date placed in service,Cost or other basis,Recovery period,Method,Convention,Depreciation deduction,Rated power (kW),Load factor,Share of its place's hours,Maintenance plan,Planned maintenance a year",
    'VMC-1 vertical machining centre,Machining,2023-07-01,100000,7,200DB,HY,14290,22.4,0.66,1/2,One inspection a year,1395',
    'Forklift,Plant,2023-07-01,20000,7,200DB,HY,2858,,,,,',
  ].join('\n')
  it('gives each its role and copies it onto the line as written; an empty cell adds nothing; the totals do not move', () => {
    const { kind, roles, r } = read(Buffer.from(CSV, 'utf8'), 'machines.csv')
    expect(kind).toBe('asset_list')
    expect(roles).toMatchObject({
      Location: 'place', 'Rated power (kW)': 'power_kw', 'Load factor': 'load_factor', "Share of its place's hours": 'hours_share',
      'Maintenance plan': 'maintenance_plan', 'Planned maintenance a year': 'maintenance_year',
    })
    expect(r.lines[0].fields).toMatchObject({ place: 'Machining', power_kw: '22.4', load_factor: '0.66', hours_share: '1/2', maintenance_plan: 'One inspection a year', maintenance_year: '1395' })
    expect(r.lines[1].fields).toEqual({ description: 'Forklift', basis: 20000, depreciation: 2858, amount: 2858, placed: '2023-07-01', recovery: '7', method: '200DB', convention: 'HY', place: 'Plant' })
    expect([r.totals.depreciation, r.totals.basis, r.flags]).toEqual([17148, 120000, []])
  })

  const CC0015 = '/Users/shreyamendi/lca/corpus/base-plant-cc0015/CC0015-asset-list-simulated.xlsx'
  const have = (() => { try { readFileSync(CC0015); return true } catch { return false } })()
  it.skipIf(!have)("CC0015's asset list (simulated, D1): 44 lines, each with where it sits; the 22 machine tools with power and plan; ties to the P&L's 6200", () => {
    const { kind, r } = read(readFileSync(CC0015), 'CC0015-asset-list-simulated.xlsx')
    expect(kind).toBe('asset_list')
    expect(r.lines).toHaveLength(44)
    expect(r.totals.depreciation).toBe(1092869.88)
    expect(r.lines.every((l) => typeof l.fields.place === 'string')).toBe(true)
    const tools = r.lines.filter((l) => l.fields.hours_share)
    expect(tools).toHaveLength(22)
    expect(tools.every((l) => l.fields.place === 'Machining' && l.fields.hours_share === '1/22' && l.fields.power_kw && l.fields.load_factor && l.fields.maintenance_year)).toBe(true)
    expect(tools.reduce((a, l) => a + Number(l.fields.maintenance_year), 0)).toBe(42290)
  })
})
