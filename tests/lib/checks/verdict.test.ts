/**
 * CHK-1, the one check service, on a real bill log: NYCHA's 12 electricity bills for one meter (tests/fixtures/bills).
 * The answer set was worked from the file before the service was written: the bills share their boundary days (each
 * ends on the day the next starts), the first starts 23 Jan 2024 and the last ends 23 Jan 2025, so 2024's 366 days are
 * covered from 23 Jan, 344 of them, with none for 1 to 22 Jan; 2025 has 22 days (1 to 22 Jan). The duplicate and the
 * overlap are planted in a copy, as the ledger checks' tests plant theirs: the first bill entered a second time (a second
 * log names it "file row 1"), and the second bill's start typed ten days early.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { massWords, periodFindings, siteVerdict, withheld, type SiteBill } from '@/lib/checks/verdict'

const FILE = path.join(process.cwd(), 'tests/fixtures/bills/nycha-electric-bills-holmes-towers-2024.csv')
const nycha = (): SiteBill[] => {
  const [head, ...rows] = readFileSync(FILE, 'utf8').trim().split('\n').map((l) => l.split(',').map((c) => c.replace(/^"|"$/g, '')))
  const col = (r: string[], k: string) => r[head.indexOf(k)]
  return rows.map((r) => ({
    id: Number(col(r, 'umis_bill_id')), number: col(r, 'umis_bill_id'), meter: 1, service: 'electricity', billDate: col(r, 'service_end_date').slice(0, 10),
    start: col(r, 'service_start_date').slice(0, 10), end: col(r, 'service_end_date').slice(0, 10), quantity: col(r, 'consumption_kwh'), unit: 'kWh', total: col(r, 'current_charges'),
  }))
}
const site = (bills: SiteBill[], region: string | null = 'NYCW', year = 2024) => siteVerdict({ name: 'Holmes Towers', region, year, bills })

describe('the site and its year (CHK-1)', () => {
  it("NYCHA's 2024: the region passes; the bills cover 344 of 366 days, none for 1 to 22 Jan; no overlap, no duplicate", () => {
    const v = site(nycha())
    // G3-4: the checks that pass are listed too, in words.
    expect(v.findings.map((f) => [f.check, f.verdict])).toEqual([['region', 'passes'], ['days', 'warns'], ['duplicate', 'passes'], ['overlap', 'passes']])
    expect(v.findings.slice(2).map((f) => f.said)).toEqual([
      'No electricity bill is in the books twice: 12 distinct bills.',
      'No two electricity bills overlap: each starts the day the last one ends, so no day is counted twice.',
    ])
    expect(v.days).toMatchObject([{ covered: 344, of: 366, gaps: ['1 to 22 Jan'], bills: 12, undated: 0 }])
    expect(v.findings[1].said).toBe("The electricity bills' service periods cover 344 of 366 days of 2024: none for 1 to 22 Jan.")
    expect([v.verdict, v.year?.verdict]).toEqual(['warns', 'warns'])
    expect(v.said).toBe('Shown, with one thing to check: electricity bills cover 344 of 366 days.')
  })
  it('2025: the last bill reaches 23 Jan, so 22 of 365 days, the rest of the year a gap', () => {
    expect(site(nycha(), 'NYCW', 2025).days).toMatchObject([{ covered: 22, of: 365, gaps: ['23 Jan to 31 Dec'] }])
  })
  it('the same bill twice fails and holds back energy, spend and carbon (planted: the first bill entered again from a second log)', () => {
    const bills = nycha()
    // Entered later, so its id is higher than every other bill's (as in the books).
    const again = { ...bills[0], id: Math.max(...bills.map((b) => b.id)) + 1, number: 'file row 1' }
    const v = site([...bills, again])
    const dup = v.findings.find((f) => f.check === 'duplicate')!
    expect([v.verdict, dup.verdict, dup.withholds]).toEqual(['fails', 'fails', ['energy', 'spend', 'scope1', 'scope2']])
    expect(dup.rows).toEqual(['bill 13674495 (2024-01-23 to 2024-02-22) and bill file row 1 (2024-01-23 to 2024-02-22)'])
    expect(withheld(v, 'scope2')?.check).toBe('duplicate')
    // The copy is not also reported as an overlap, and the days covered do not change.
    expect([v.findings.find((f) => f.check === 'overlap')?.verdict, v.days[0].covered]).toEqual(['passes', 344])
  })
  it('periods that overlap warn with the days counted twice (planted: the second bill starting 12 Feb, ten days early)', () => {
    const bills = nycha()
    bills[1] = { ...bills[1], start: '2024-02-12' }
    const v = site(bills)
    const o = v.findings.find((f) => f.check === 'overlap')!
    expect([o.verdict, o.rows]).toEqual(['warns', ['bill 13674495 (2024-01-23 to 2024-02-22) and bill 13798253 (2024-02-12 to 2024-03-22), 10 days']])
    expect(v.verdict).toBe('warns')
  })
  it("R5: a year's bill over twelve monthly ones overlaps each of them at that month's days (365 in all), never a neighbour's end", () => {
    // CC0015's case: the ITAC year's record (1 Jan to 31 Dec) dropped beside the same year's monthly bills. Before R5 only
    // neighbours by start were compared, at the first one's end: two pairs, the second "334 days" for a 28-day February.
    const ends = ['01-31', '02-28', '03-31', '04-30', '05-31', '06-30', '07-31', '08-31', '09-30', '10-31', '11-30', '12-31']
    const month = (i: number): SiteBill => ({ id: i + 1, number: `2023-${ends[i]}`, meter: 1, service: 'electricity', billDate: `2023-${ends[i]}`, start: `2023-${String(i + 1).padStart(2, '0')}-01`, end: `2023-${ends[i]}`, quantity: '100', unit: 'kWh', total: '10' })
    const year: SiteBill = { id: 13, number: '2023', meter: 1, service: 'electricity', billDate: '2023-12-31', start: '2023-01-01', end: '2023-12-31', quantity: '1200', unit: 'kWh', total: '120' }
    const o = periodFindings([...ends.map((_, i) => month(i)), year], '2023-01-01', '2023-12-31', '2023').findings.find((f) => f.check === 'overlap')!
    const days = o.rows!.map((r) => Number(r.match(/, (\d+) days?$/)![1]))
    expect([o.verdict, o.rows!.length, days, days.reduce((a, d) => a + d, 0)]).toEqual(['warns', 12, [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31], 365])
    expect(o.rows![1]).toBe('bill 2023 (2023-01-01 to 2023-12-31) and bill 2023-02-28 (2023-02-01 to 2023-02-28), 28 days')
    // Monthly bills alone, each the day after the last: no overlap.
    expect(periodFindings(ends.map((_, i) => month(i)), '2023-01-01', '2023-12-31', '2023').findings.find((f) => f.check === 'overlap')!.verdict).toBe('passes')
  })
  it('the grid region: none fails and holds back scope 2; the US average warns; a subregion passes', () => {
    const none = site(nycha(), null)
    expect([none.verdict, none.findings[0].withholds, withheld(none, 'scope2')?.check]).toEqual(['fails', ['scope2'], 'region'])
    expect(site(nycha(), 'US').findings[0]).toMatchObject({ check: 'region', verdict: 'warns', short: 'US average grid' })
    expect(site(nycha(), 'NYCW').findings[0].said).toBe('Grid region: New York City and Westchester (NYCW).')
  })
  it('a meter whose bills are not seen to share a day counts their end days: a lone bill shows no one-day gap', () => {
    const [first] = nycha()
    // The first bill alone over its own period: 23 Jan to 22 Feb, end day counted (31 days), no gap inside it.
    const p = periodFindings([first], '2024-01-23', '2024-02-22', 'its period')
    expect(p.days).toMatchObject([{ covered: 31, of: 31, gaps: [] }])
  })
  it('a ledger check reads the gaps between two bills with their dates and the bills either side', () => {
    const bills = nycha().filter((_, i) => i !== 5)
    const gap = periodFindings(bills, '2024-01-01', '2024-12-31', '2024').days[0].gapRanges.find((g) => g.after && g.before)!
    expect([gap.from, gap.to, gap.after!.end, gap.before!.start]).toEqual([nycha()[5].start, isoDayBefore(nycha()[5].end!), nycha()[5].start, nycha()[5].end])
  })
})

describe('mass in words', () => {
  it('under a kilogram in grams, else kilograms', () => {
    expect([massWords('0.185'), massWords('1'), massWords('1534.8'), massWords('0.0004')]).toEqual(['185 g', '1 kg', '1,534.8 kg', '0.4 g'])
  })
})

function isoDayBefore(d: string) { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() - 1); return t.toISOString().slice(0, 10) }
