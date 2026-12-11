/**
 * Plan item 2, machines kept in `assets` (lib/plant/asset-rows.ts, migrate-293): which list lines become rows and which stay
 * read from the file, and why; the tag; what a row holds; its tax years.
 */
import Decimal from 'decimal.js'
import { describe, expect, it } from 'vitest'
import { listTag, rowOfLine, TAX_BOOK, taxSchedule } from '@/lib/plant/asset-rows'

const places = [
  { id: '1', name: 'CC0015 plant', kind: 'site', machine: false },
  { id: '2', name: 'Machining', kind: 'operation', machine: true },
]
const line = (fields: Record<string, any>, row = 4) => ({ ref: `list.xlsx row ${row}`, fields: { description: 'VF-1 Haas VF-2', basis: 100000, placed: '2023-07-01', recovery: '7', method: '200DB', convention: 'HY', place: 'Machining', ...fields } })
const bare = { ratedKw: null, loadFactor: null, hoursShare: null, maintenancePlan: null, maintenancePerYear: null, source: 'list.xlsx row 4' }

describe('asset rows from a fixed-asset list', () => {
  it('tags a line by its document and its row in the file', () => {
    expect(listTag(12, 'CC0015-asset-list-simulated.xlsx row 4')).toBe('list:d12:r4')
    expect(listTag(12, 'no row here')).toBeNull()
  })

  it('a MACRS GDS line at a place is a row: its class, its power, its plan and where it came from', () => {
    const r = rowOfLine(9, line({ power_kw: '22.4', load_factor: '0.66', hours_share: '1/22', maintenance_plan: ' Haas RD0080 ', maintenance_year: '2,795' }), [], places, '1')
    expect(r).toEqual({ tag: 'list:d9:r4', values: {
      name: 'VF-1 Haas VF-2', costCenterId: 2, basis: '100000.00', day: '2023-07-01', klass: '7-year',
      ratedKw: '22.4', loadFactor: '0.66', hoursShare: '0.045454545454545455', maintenancePlan: 'Haas RD0080', maintenancePerYear: '2795.00', source: 'list.xlsx row 4',
    } })
    expect((rowOfLine(9, line({ recovery: '5', placed: '7/1/2023', place: 'Plant' }), [], places, '1') as any).values)
      .toEqual({ name: 'VF-1 Haas VF-2', costCenterId: 1, basis: '100000.00', day: '2023-07-01', klass: '5-year', ...bare })
    // Every Table A-1 class is kept now (migrate-293), 150% declining balance for 15 and 20 years.
    expect((rowOfLine(9, line({ recovery: '10' }), [], places, '1') as any).values.klass).toBe('10-year')
    expect((rowOfLine(9, line({ recovery: '15', method: '150DB' }), [], places, '1') as any).values.klass).toBe('15-year')
    // A load factor or share above one is not kept (the column refuses it).
    expect((rowOfLine(9, line({ load_factor: '1.5', hours_share: '2' }), [], places, '1') as any).values).toMatchObject({ loadFactor: null, hoursShare: null })
    expect(TAX_BOOK('7-year')).toBe('Tax book only: MACRS 7-year by IRS Publication 946 Table A-1 (half-year). No book life: the list states none')
  })

  it('where Pools placed the line wins over its Location', () => {
    const pooled = [{ documentId: 9, ref: 'VF-1 Haas VF-2', placed: 'rest', placeId: null }]
    expect((rowOfLine(9, line({}), pooled, places, '1') as any).values.costCenterId).toBe(1)
    expect(rowOfLine(9, line({}), [{ ...pooled[0], placed: 'outside' }], places, '1')).toEqual({ tag: 'list:d9:r4', why: 'placed outside on Pools, at no place' })
  })

  it('a line the register cannot keep stays read from the file, saying why', () => {
    const why = (f: Record<string, any>) => (rowOfLine(9, line(f), [], places, '1') as any).why
    expect(why({ method: 'SL' })).toBe('Table A-8, 7 years is not MACRS GDS (Table A-1, half-year), the tax book a row keeps: read from the file')
    expect(why({ convention: 'MQ' })).toBe('no MACRS class read: the MQ convention: only the half-year tables are read here')
    expect(why({ place: 'Paint shop' })).toBe('its Location (Paint shop) is no place on the map: not placed yet')
    expect(why({ place: undefined })).toBe('no Location: not placed yet')
    expect(why({ placed: '2023' })).toBe('no day placed in service read (2023)')
  })

  it("a row's tax years are Pub 946 Table A-1 by macrs(): they add up to the basis", () => {
    const s = taxSchedule('242075.11', '2023-07-01', '7-year')
    expect(s.map((x) => x.year)).toEqual([2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030])
    expect([s[0].amount, s[3].amount]).toEqual(['34592.53', '30235.18'])
    expect(s.reduce((a, x) => a.plus(x.amount), new Decimal(0)).toFixed(2)).toBe('242075.11')
    const t = taxSchedule('50000.00', '2020-03-01', '20-year')
    expect([t.length, t[0].amount, t.reduce((a, x) => a.plus(x.amount), new Decimal(0)).toFixed(2)]).toEqual([21, '1875.00', '50000.00'])
  })
})
