/**
 * The document readers' small rules (stage C2), on strings as the real files print them (Steel Dynamics and
 * thyssenkrupp EPDs, the two safety sheets, the Grainger scan). The readings themselves are scored in
 * tests/answers/documents.test.ts.
 */
import { describe, expect, it } from 'vitest'
import { casValid, dateOrder, gwpPart, parseDate, parseMoney, parsePrinted } from '@/lib/intake/documents'
import { glueScripts, joinFrags } from '@/lib/intake/pdf'

describe('parsePrinted: numbers as an EPD prints them', () => {
  it('reads plain and scientific numbers, with half a unit of the last printed digit', () => {
    expect(parsePrinted('1.14')!.value.toString()).toBe('1.14')
    expect(parsePrinted('1.14')!.half.toString()).toBe('0.005')
    expect(parsePrinted('1.98E-10')!.value.toString()).toBe('1.98e-10')
    expect(parsePrinted('1.98E-10')!.half.toString()).toBe('5e-13')
    expect(parsePrinted('-1.49E+03')!.value.toNumber()).toBe(-1490)
    expect(parsePrinted('2.1E+01')!.half.toNumber()).toBe(0.5)
  })
  it('takes a printed zero as exactly zero', () => {
    expect(parsePrinted('0.00E+00')!.half.toNumber()).toBe(0)
  })
  it('reads "-" and MND as declared absent, and words as not a number', () => {
    expect(parsePrinted('-')).toBeNull()
    expect(parsePrinted('MND')).toBeNull()
    expect(parsePrinted('X')).toBeUndefined()
    expect(parsePrinted('tonne')).toBeUndefined()
  })
})

describe('casValid: the CAS check digit', () => {
  it('accepts the numbers on the two safety sheets', () => {
    for (const cas of ['25068-38-6', '14808-60-7', '68609-97-2', '84852-15-3', '13463-67-7', '1333-86-4', '1330-20-7', '100-41-4', '112945-52-5', '107-98-2', '25036-25-3']) {
      expect(casValid(cas), cas).toBe(true)
    }
  })
  it('refuses a misread digit (a mod-10 check: it catches most misreads, not all; "1380-20-7" happens to pass)', () => {
    expect(casValid('1330-20-8')).toBe(false)
    expect(casValid('1330-21-7')).toBe(false)
    expect(casValid('1380-20-7')).toBe(true)
  })
})

describe('parseDate: dates as the documents print them', () => {
  it('reads each form in the corpus', () => {
    expect(parseDate('June 30, 2027')).toBe('2027-06-30')
    expect(parseDate('28.01.2030')).toBe('2030-01-28')
    expect(parseDate('20-Jul-2018')).toBe('2018-07-20')
    expect(parseDate('04/24/2025')).toBe('2025-04-24')
  })
  it('asks about a slashed date that can be read two ways, unless the document settles the order', () => {
    expect(parseDate('06/08/2025')).toBe('ambiguous')
    const order = dateOrder('INVOICE DATE 04/24/2025 DUE DATE 06/08/2025')
    expect(order).toBe('mdy')
    expect(parseDate('06/08/2025', order)).toBe('2025-06-08')
  })
  it('refuses a date that does not exist', () => {
    expect(parseDate('31.02.2030')).toBeNull()
  })
})

describe('parseMoney', () => {
  it('reads amounts, and joins a scan\'s "439. 55" saying it was repaired', () => {
    expect(parseMoney('439.55')).toEqual({ value: expect.anything(), repaired: false })
    expect(parseMoney('$1,330.38')!.value.toNumber()).toBe(1330.38)
    const r = parseMoney('439. 55')!
    expect(r.value.toNumber()).toBe(439.55)
    expect(r.repaired).toBe(true)
  })
  it('does not read a garbled amount', () => {
    expect(parseMoney('439^5')).toBeNull()
  })
})

describe('joinFrags: pieces of one line', () => {
  it('closes a word split in two and keeps a real gap', () => {
    // Steel Dynamics page 1: "June 30, 202" and "7" touch; the Grainger copier layer's "439." and "55" are 1.4 pt apart at 9 pt.
    expect(joinFrags([{ x: 411, y: 614, w: 81, h: 12, s: 'June 30, 202' }, { x: 492, y: 614, w: 7, h: 12, s: '7' }])).toBe('June 30, 2027')
    expect(joinFrags([{ x: 547.9, y: 108.9, w: 16.4, h: 9, s: '439.' }, { x: 565.7, y: 108.9, w: 9.7, h: 9, s: '55' }])).toBe('439.55')
    expect(joinFrags([{ x: 330, y: 111, w: 35, h: 9, s: 'AMOUNT' }, { x: 369, y: 111, w: 20, h: 9, s: 'DUE' }])).toBe('AMOUNT DUE')
  })
  it('keeps a narrow word gap between words (Sherwin-Williams EPD: "Declared" and "Unit:" 1.2 pt apart at 8 pt)', () => {
    expect(joinFrags([{ x: 78.5, y: 601.9, w: 29.6, h: 8, s: 'Declared' }, { x: 109.3, y: 601.9, w: 16, h: 8, s: 'Unit:' }])).toBe('Declared Unit:')
  })
})

describe('gwpPart: which part of global warming a row reports, by its words (held-out batch 2)', () => {
  it('reads the EN 15804+A2 split however it is spelled', () => {
    expect(gwpPart('GWP-total')).toBe('total')
    expect(gwpPart('Climate Change – total - GWPtot [kg CO2 eq.]')).toBe('total')
    expect(gwpPart('Greenhouse potential -fossil eq. kg CO2')).toBe('fossil')
    expect(gwpPart('Climate Change, biogenic - GWPb [kg CO2 eq.]*')).toBe('biogenic')
    expect(gwpPart('Global warming potential -land use eq. kg CO2 and land use change')).toBe('luluc')
  })
  it('keeps a plain GWP plain, and leaves out GWP-GHG and rows that are not GWP', () => {
    expect(gwpPart('Global warming potential (GWP)')).toBe('plain')
    expect(gwpPart('IPCC AR6 GWP 100, excl biogenic CO2 [kg CO2 eq.]')).toBe('plain')
    expect(gwpPart('GWP-GHG [kg CO2 eq.]****')).toBeNull()
    expect(gwpPart('Ozone depletion - ODP [kg CFC-11 eq.]')).toBeNull()
  })
})

describe('parsePrinted: decimal commas (Hydro EPD)', () => {
  it('reads "4,15E+00" as 4.15 with its rounding', () => {
    expect(parsePrinted('4,15E+00')!.value.toNumber()).toBe(4.15)
    expect(parsePrinted('4,15E+00')!.half.toNumber()).toBe(0.005)
  })
})


describe('glueScripts: a subscript joins its word (held-out batch 4, EPD Norge page 6)', () => {
  it('joins the 5.8 pt "2" to "kg CO" and leaves the numbers alone', () => {
    const row = [
      { x: 176.6, y: 132.1, w: 19.2, h: 7, s: 'kg CO' }, { x: 195.7, y: 133.9, w: 3.1, h: 5.8, s: '2' },
      { x: 200.4, y: 132.1, w: 10.5, h: 7, s: '-eq' }, { x: 234.1, y: 132.7, w: 25.8, h: 7, s: '6.91E-01' },
    ]
    expect(glueScripts(row).map((f) => f.s)).toEqual(['kg CO2', '-eq', '6.91E-01'])
    expect(joinFrags(glueScripts(row))).toBe('kg CO2 -eq 6.91E-01')
  })
  it('never glues a digit to a number, nor a digit of the same size', () => {
    expect(glueScripts([{ x: 234.1, y: 132.7, w: 25.8, h: 7, s: '6.91E-01' }, { x: 259.9, y: 134, w: 3, h: 5.8, s: '2' }]).length).toBe(2)
    expect(glueScripts([{ x: 176.6, y: 132.1, w: 19.2, h: 7, s: 'kg CO' }, { x: 195.7, y: 132.1, w: 4, h: 7, s: '2' }]).length).toBe(2)
  })
})
