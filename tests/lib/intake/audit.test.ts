/**
 * An energy audit report read from its own tables (V2 sprint T7), on made-up pages of two layouts: only a row whose cost
 * over its saving is the payback printed is a measure. The figures are written here by hand; nothing is from a real report.
 */
import { describe, expect, it } from 'vitest'
import { auditRows, correctMeasure, isAudit, pays, readAudit } from '@/lib/intake/audit'
import { classifyDocument } from '@/lib/intake/documents'
import type { PdfText } from '@/lib/intake/pdf'

type Cell = [x: number, s: string]
const page = (n: number, rows: Array<[y: number, ...Cell[]]>, scanned = false) => ({
  page: n, width: 612, height: 792, images: scanned ? 1 : 0, invisibleText: false, scanned, ocr: false,
  frags: rows.flatMap(([y, ...cs]) => cs.map(([x, s]) => ({ x, y, w: s.length * 5, h: 11, s }))),
})
const doc = (...pages: ReturnType<typeof page>[]): PdfText => ({ pages, restricted: false })

// Numbered measures, cost then saving; the units on another page; a name wrapped round its figures; totals; a bad row.
const numbered = doc(
  page(1, [[80, [200, 'Energy Audit Report']], [100, [200, 'Example Works, made up for a test']]]),
  page(2, [
    [100, [330, 'ID'], [380, 'First Cost ($)'], [450, 'Savings ($)'], [520, 'Payback (yrs)']],
    [130, [78, 'Seal the oven doors'], [329, 'ECM1'], [396, '$1,000'], [454, '$400'], [521, '2.5']],
    [153, [78, 'Fit low flow taps in the']], [160, [329, 'WCM1'], [396, '$600**'], [454, '$300'], [521, '2.0']], [167, [78, 'wash room']],
    [190, [78, 'Change the lamps'], [329, 'ECM2'], [396, '$900'], [454, '$100'], [521, '7.0']],
    [210, [298, 'Totals'], [396, '$1,600'], [454, '$700'], [521, '2.3']],
  ]),
  page(3, [
    [100, [200, 'Annual'], [280, '(kWh)'], [342, '(therms)'], [401, '(gallons/year)']],
    [120, [86, '$1,000'], [154, '$400'], [225, '2.5'], [282, '0'], [345, '520'], [431, '0']],
    [180, [280, '(kWh)'], [342, '(therms)'], [401, '(gallons/year)']],
    [200, [86, '$600'], [154, '$300'], [225, '2.0'], [282, '0'], [345, '100'], [405, '9,000']],
  ]),
  page(4, [[100, [86, 'A drawing']]], true),
)
// No numbers of its own, saving before cost, the kWh in the same table, "$" printed apart.
const plain = doc(
  page(1, [[80, [150, 'Industrial Energy Assessment']], [90, [150, 'Made up for a test']]]),
  page(2, [
    [100, [300, 'Energy (kWh/yr)'], [390, 'Savings ($/yr)'], [460, 'Cost ($)'], [530, 'Payback (yrs)']],
    [120, [72, 'Repair compressed air leaks'], [310, '50,000'], [395, '$'], [401, '5,000'], [465, '$'], [471, '2,500'], [540, '0.5']],
    [140, [72, 'Insulate the steam lines'], [310, '0'], [395, '$'], [401, '1,200'], [465, '$'], [471, '3,600'], [540, '3.0']],
    [160, [72, 'Total'], [310, '50,000'], [395, '$'], [401, '6,200'], [465, '$'], [471, '6,100'], [540, '1.0']],
  ]),
)

describe('an energy audit report', () => {
  it('is known by its own words and by measures whose sums hold', () => {
    expect([isAudit(numbered), isAudit(plain)]).toEqual([true, true])
    expect(classifyDocument(numbered).value).toBe('recommendations')
    const other = doc(page(1, [[80, [200, 'Quarterly report on sales']], ...numbered.pages[1].frags.map((f) => [f.y, [f.x, f.s]] as [number, Cell])]))
    expect(isAudit(other)).toBe(false)
    expect(isAudit(doc(page(1, [[80, [200, 'Energy Audit']], [100, [100, 'It found nothing to change.']]])))).toBe(false)
  })

  it('reads each measure with its page, its units and nothing it did not print', () => {
    const { measures, off } = auditRows(numbered)
    expect(measures.map((m) => [m.ref, m.name, m.cost, m.saves, m.payback, m.kwh, m.mmbtu, m.volume, m.page, m.unitsPage])).toEqual([
      ['ECM1', 'Seal the oven doors', 1000, 400, 2.5, 0, 52, false, 2, 3],
      ['WCM1', 'Fit low flow taps in the wash room', 600, 300, 2, 0, 10, true, 2, 3],
    ])
    // $900 over $100 is 9 years, not 7: left out, and said.
    expect(off).toEqual([{ ref: 'ECM2', page: 2, said: '$900, $100, 7.0' }])
    const read = readAudit(numbered, 'made-up.pdf')
    expect(read.flags.map((f) => f.text).join(' ')).toMatch(/ECM2 \(\$900, \$100, 7\.0; page 2\)/)
    expect(read.notes!.join(' ')).toMatch(/1 page with no text of its own was not read \(4\)/)
    expect([read.totals.cost, read.totals.saved, read.refs!['cost:ECM1'], read.refs!['mmbtu:ECM1']]).toEqual([1600, 700, 'page 2', 'page 3'])
  })

  it('reads another layout: no numbers, the saving first, the kWh beside it, the total left out', () => {
    expect(auditRows(plain).measures.map((m) => [m.ref, m.name, m.cost, m.saves, m.payback, m.kwh, m.mmbtu])).toEqual([
      ['measure 1', 'Repair compressed air leaks', 2500, 5000, 0.5, 50000, null], ['measure 2', 'Insulate the steam lines', 3600, 1200, 3, 0, null],
    ])
  })

  it('holds a payback to the places it is printed to', () => {
    expect([pays(847, 412, '2.1'), pays(847, 412, '2.0'), pays(225, 31, '7.6'), pays(0, 10, '0'), pays(100, 0, '1')]).toEqual([true, false, false, false, false])
  })

  it('reads a change that costs nothing, and gives two measures with the same figures their own units', () => {
    // Found on 2026-12-25 on a real report, in its single closed run: the free one was left out, the twin lost its kWh.
    const head: [number, ...Cell[]] = [100, [330, 'ID'], [380, 'First Cost ($)'], [450, 'Savings ($)'], [520, 'Payback (yrs)']]
    const detail = (y: number, title: string, cost: string, saves: string, years: string, kwh: string, therms: string): Array<[number, ...Cell[]]> => [
      [y, [72, title]], [y + 20, [280, '(kWh)'], [342, '(therms)']], [y + 40, [86, cost], [154, saves], [225, years], [282, kwh], [345, therms]],
    ]
    const table = page(2, [head,
      [130, [78, 'Change the yard lamps'], [329, 'ECM1'], [396, '$1,800'], [454, '$545'], [521, '3.3']],
      [150, [78, 'Change the exit signs'], [329, 'ECM2'], [396, '$1,800'], [454, '$545'], [521, '3.3']],
      [170, [78, 'Set the thermostats'], [329, 'ECM3'], [396, '$0'], [454, '$980'], [521, '0.0']],
      [190, [298, 'Totals'], [396, '$3,600'], [454, '$2,070'], [521, '1.7']],
    ])
    const front = page(1, [[80, [200, 'Energy Audit Report']]])
    const said = (d: PdfText) => auditRows(d).measures.map((m) => [m.ref, m.cost, m.saves, m.kwh, m.mmbtu])
    expect(said(doc(front, table, page(3, detail(100, '9.1 ECM 1 - Yard lamps', '$1,800', '$545', '3.3', '4,885', '0')), page(4, detail(100, '9.2 ECM2 - Exit signs', '$1,800', '$545', '3.3', '4,888', '0')), page(5, detail(100, '9.3 ECM3 - Thermostats', '$0', '$980', '0', '3,172', '810'))))).toEqual([
      ['ECM1', 1800, 545, 4885, 0], ['ECM2', 1800, 545, 4888, 0], ['ECM3', 0, 980, 3172, 81],
    ])
    // No number above the twins' rows: their units stay unread, never guessed. A free row with no number is no measure.
    expect(said(doc(front, table, page(3, detail(100, 'Lamps', '$1,800', '$545', '3.3', '4,885', '0')), page(4, detail(100, 'Not a measure', '$0', '$75', '0', '12', '0'))))).toEqual([
      ['ECM1', 1800, 545, null, null], ['ECM2', 1800, 545, null, null], ['ECM3', 0, 980, null, null],
    ])
  })

  it('a person\'s correction lands on the measure Plan reads', () => {
    const { lines } = readAudit(numbered, 'made-up.pdf')
    const fixed = correctMeasure(correctMeasure(lines, 'cost:ECM1', '1100'), 'measure:WCM1', null)
    expect(fixed.map((l) => [l.fields.ref, l.fields.cost])).toEqual([['ECM1', 1100]])
  })
})
