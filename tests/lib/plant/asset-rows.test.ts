/**
 * Plan item 2, machines kept in `assets` (lib/plant/asset-rows.ts): which list lines become rows and which stay read from
 * the file, and why; the tag; the schedule a row gives; the SQL that keeps list rows out of the books.
 */
import Decimal from 'decimal.js'
import { describe, expect, it } from 'vitest'
import { BOOK_LIFE, BOOKS_ONLY, listTag, rowOfLine, rowSchedule } from '@/lib/plant/asset-rows'

const places = [
  { id: '1', name: 'CC0015 plant', kind: 'site', machine: false },
  { id: '2', name: 'Machining', kind: 'operation', machine: true },
]
const line = (fields: Record<string, any>, row = 4) => ({ ref: `list.xlsx row ${row}`, fields: { description: 'VF-1 Haas VF-2', basis: 100000, placed: '2023-07-01', recovery: '7', method: '200DB', convention: 'HY', place: 'Machining', ...fields } })

describe('asset rows from a fixed-asset list', () => {
  it('tags a line by its document and its row in the file', () => {
    expect(listTag(12, 'CC0015-asset-list-simulated.xlsx row 4')).toBe('list:d12:r4')
    expect(listTag(12, 'no row here')).toBeNull()
  })

  it('a 5- or 7-year MACRS line at a place is a row: straight line over the recovery period (assumed), salvage 0', () => {
    const r = rowOfLine(9, line({}), [], places, '1')
    expect(r).toEqual({ tag: 'list:d9:r4', values: { name: 'VF-1 Haas VF-2', costCenterId: 2, basis: '100000.00', day: '2023-07-01', klass: '7-year', lifeMonths: 84 } })
    expect((rowOfLine(9, line({ recovery: '5', placed: '7/1/2023', place: 'Plant' }), [], places, '1') as any).values).toEqual({ name: 'VF-1 Haas VF-2', costCenterId: 1, basis: '100000.00', day: '2023-07-01', klass: '5-year', lifeMonths: 60 })
    expect(BOOK_LIFE(7, '200DB', 'HY')).toBe('Book life 7 years straight line, assumed: the list states only its tax method (MACRS 200DB HY, 7-year)')
  })

  it('where Pools placed the line wins over its Location', () => {
    const pooled = [{ documentId: 9, ref: 'VF-1 Haas VF-2', placed: 'rest', placeId: null }]
    expect((rowOfLine(9, line({}), pooled, places, '1') as any).values.costCenterId).toBe(1)
    expect(rowOfLine(9, line({}), [{ ...pooled[0], placed: 'outside' }], places, '1')).toEqual({ tag: 'list:d9:r4', why: 'placed outside on Pools, at no place' })
  })

  it('a line the register cannot keep stays read from the file, saying why', () => {
    const why = (f: Record<string, any>) => (rowOfLine(9, line(f), [], places, '1') as any).why
    expect(why({ recovery: '10' })).toBe('Table A-1, 10-year is not a class the register keeps (MACRS 5- or 7-year): read from the file')
    expect(why({ method: 'SL' })).toBe('Table A-8, 7 years is not a class the register keeps (MACRS 5- or 7-year): read from the file')
    expect(why({ convention: 'MQ' })).toBe('no MACRS class read: the MQ convention: only the half-year tables are read here')
    expect(why({ place: 'Paint shop' })).toBe('its Location (Paint shop) is no place on the map: not placed yet')
    expect(why({ place: undefined })).toBe('no Location: not placed yet')
    expect(why({ placed: '2023' })).toBe('no day placed in service read (2023)')
  })

  it("a row's schedule is Pub 946 Table A-1 by macrs(): its years add up to the basis", () => {
    const s = rowSchedule({ basis: '242075.11', placedInService: '2023-07-01', macrsClass: '7-year' })
    expect(s.map((x) => x.year)).toEqual([2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030])
    expect([s[0].amount, s[3].amount]).toEqual(['34592.53', '30235.18'])
    expect(s.reduce((a, x) => a.plus(x.amount), new Decimal(0)).toFixed(2)).toBe('242075.11')
  })

  it("the books' readers leave a list's rows out unless the books are kept in LCAPIX", () => {
    expect(BOOKS_ONLY('a')).toBe("(NOT left(COALESCE(a.tag, ''), 5) = 'list:' OR COALESCE((SELECT s.books_kept_in FROM org_settings s WHERE s.org_id = a.org_id), 'lcapix') = 'lcapix')")
  })
})
