/** V2 sprint, T8: the sum behind a weight from a 3D file, by hand; the densities to pick from; and what a zip is told. */
import { describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import { MATERIALS } from '@/lib/shapes/densities'
import { against, kilograms, picked, saidCm3, saidGrams, sumWords, weigh, type Picked } from '@/lib/shapes/weigh'
import { cm3 } from '@/lib/shapes/weigh'
import { zipSaid } from '@/lib/intake/zip'

const al = picked({ material: 'al-6061' }) as Picked, steel = picked({ material: 'steel-1008' }) as Picked

describe('the sum', () => {
  // A hub of 13,000 mm3 in aluminum with two screws of 272.04 mm3 in steel: 35.1 g and 4.283 g.
  it('is volume x density, body by body, with every copy counted', () => {
    const bodies = [{ name: 'hub', copies: 1, volumeMm3: '13000' }, { name: 'screw', copies: 2, volumeMm3: '272.04' }]
    const w = weigh(bodies, [al, steel])
    expect(w.rows.map((g) => g.toFixed(5))).toEqual(['35.10000', '4.28300'])
    expect([kilograms(w.grams), w.volumeCm3.toFixed()]).toEqual(['0.039383', '13.54408'])
    expect(sumWords(bodies, [al, steel])).toBe('13 cm³ x 2.70 g/cm³ (aluminum 6061, PNNL-15870 Rev. 2) + 0.544 cm³ x 7.872 g/cm³ (low carbon steel 1008, PNNL-15870 Rev. 2)')
    expect(sumWords(bodies, [al, al], false)).toBe('13.544 cm³ x 2.70 g/cm³ (aluminum 6061)')
  })
  it('says a tiny figure, and never rounds it to nothing', () => {
    expect([saidCm3(cm3('0.0123')), saidGrams(cm3('0.0123').times('2.7'))]).toEqual(['0.0000123', '0.0000332'])
  })
  it('says how far a new weight is from the one there', () => {
    expect([against('0.12', '0.1'), against('0.0384', '0.1'), against('0.1', '0.1'), against('5', '0.1')]).toEqual(['20.0% more', '61.6% less', 'the same to a tenth of a percent', '4,900% more'])
  })
})

describe('what a person picks', () => {
  it('nothing is picked for them, and a density of their own needs a name, a number in range and a source', () => {
    expect(picked(null)).toBe('Say what it is made of.')
    expect(picked({ material: 'aluminum' })).toBe('Say what it is made of.')
    expect(picked({ name: 'Acetal', density: '1.41', source: 'the supplier' })).toEqual({ name: 'Acetal', density: '1.41', source: 'the supplier', url: null })
    expect(picked({ name: 'Acetal', density: '1410', source: 'the supplier' })).toMatch(/check its unit/)
    expect(picked({ name: 'Acetal', density: '0', source: 'the supplier' })).toMatch(/more than 0/)
    expect(picked({ name: 'Acetal', density: 'NaN', source: 'the supplier' })).toMatch(/more than 0|a number/)
    expect(picked({ name: 'Acetal', density: '1.41', source: ' ' })).toBe('Say where the density comes from.')
  })
  it('every material in the list has a density in range, its source and where to read it, once', () => {
    expect(new Set(MATERIALS.map((m) => m.key)).size).toBe(MATERIALS.length)
    for (const m of MATERIALS) {
      expect(Number(m.density), m.name).toBeGreaterThan(0.8)
      expect(Number(m.density), m.name).toBeLessThan(9)
      expect(m.source && /^https:\/\//.test(m.url), m.name).toBeTruthy()
    }
  })
})

describe('a zip', () => {
  const zip = (name: string) => { const z = XLSX.CFB.utils.cfb_new({ type: 'zip' } as any); XLSX.CFB.utils.cfb_add(z, `/${name}`, Buffer.from('x')); return Buffer.from(XLSX.CFB.write(z, { type: 'buffer', fileType: 'zip' } as any) as any) }
  it('is not opened, and says what to do; a workbook is still a workbook', () => {
    expect(zipSaid(zip('bracket.STEP'), 'a.zip')).toMatch(/Unzip it and drop the 3D file/)
    expect(zipSaid(zip('bill.pdf'), 'a.zip')).toMatch(/Unzip it and drop the files inside/)
    expect(zipSaid(zip('bill.pdf').subarray(0, 40), 'a.zip')).toMatch(/cut short/)
    const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['a'], [1]]), 'S')
    for (const bookType of ['xlsx', 'ods', 'xlsb'] as const) expect(zipSaid(XLSX.write(book, { type: 'buffer', bookType }), `b.${bookType}`)).toBeNull()
    expect(zipSaid(Buffer.from('ISO-10303-21;'), 'a.step')).toBeNull()
  })
})
