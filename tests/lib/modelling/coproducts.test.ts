/** R9e: splits against published worked cases and the hand product (docs/testing/v2-sprint/T3-hand.md). */
import Decimal from 'decimal.js'
import { describe, expect, it } from 'vitest'
import { evaluate } from '@/lib/model/engine'
import { fractions, sharesShown } from '@/lib/model/coproducts'
import type { CoProducts } from '@/lib/model/types'
import { bracketModel } from './bracket'

const x = (a: string, b: string) => new Decimal(a).times(b).toFixed()
const split = (basis: CoProducts['basis'], figures: string[]): CoProducts => ({ basis, reason: 'published', outputs: figures.map((v, i) => ({ label: `output ${i + 1}`, [basis === 'mass' ? 'massKg' : basis === 'energy' ? 'energyMj' : 'valueUsd']: v })) })
const cases: Array<{ name: string; c: CoProducts; of: string; published: string[]; within?: number }> = [
  { name: 'PEF method, Table 17, beef, by value', c: split('value', [x('49', '3'), x('8', '0.19'), x('7', '0.4'), x('7', '0.18'), x('7', '0.8')]), of: '100', published: ['92.9', '1.0', '1.8', '0.8', '3.5'] },
  { name: 'PEF method, Table 19, sheep, by value', c: split('value', [x('44', '7'), x('4', '0.01'), x('6', '0.01'), x('13', '0.15'), x('14', '0.35')]), of: '100', published: ['97.8', '0.0127', '0.0190', '0.618', '1.6'], within: 0.01 },
  { name: 'GHG Protocol pulp and paper, Table B1, by heat content', c: split('energy', ['245', '1178', '947', '639']), of: '174000', published: ['14167', '68120', '54762', '36951'] },
  { name: 'GHG Protocol pulp and paper, Table B2, by work potential', c: split('energy', ['245', '320', '210', '109']), of: '174000', published: ['48200', '63000', '41200', '21500'], within: 0.01 },
  { name: 'GHG Protocol Product Standard, Figure 9.3, by mass', c: split('mass', ['60', '40']), of: '100', published: ['60', '40'] },
]
describe('co-products (R9e)', () => {
  it.each(cases)('$name', ({ c, of, published, within }) => {
    fractions(c).forEach((f, i) => {
      const got = f.times(of), places = (published[i].split('.')[1] ?? '').length
      const same = got.toDecimalPlaces(places, Decimal.ROUND_HALF_UP).eq(published[i])
      // 14,167.5 is printed as 14,167: half a unit of the last printed place.
      const close = got.minus(published[i]).abs().lte(new Decimal(10).pow(-places).div(2))
      const rounded = within != null && (got.minus(published[i]).abs().div(published[i]).lte(within) || got.toDecimalPlaces(places).eq(published[i]))
      expect(same || close || rounded, `${got.toFixed()} against ${published[i]}`).toBe(true)
    })
    expect(sharesShown(c).reduce((a, s) => a.plus(s), new Decimal(0)).toFixed()).toBe('100')
  })
  it('shows shares that add to exactly 100 when they do not divide evenly', () => {
    expect(sharesShown(split('mass', ['1', '1', '1']))).toEqual(['33.3334', '33.3333', '33.3333'])
  })
  it('the bracket keeps 80% of what is made up to its Cut step', () => {
    const m = bracketModel()
    m.recipes.r.operations[0].coProducts = { basis: 'mass', reason: 'offcuts are the same steel', outputs: [{ label: 'Painted bracket', massKg: '1.2' }, { label: 'Offcuts', massKg: '0.3' }] }
    const r = evaluate(m, 'BR', { asOf: '2026-12-01' })
    expect([r.cost, r.kg]).toEqual(['4.0568', '3.084'])
    const off = r.operations[0].inputs.find((i) => i.coProduct)!
    expect([off.cost, off.kg]).toEqual(['-0.7392', '-0.686'])
    const lines = r.operations.flatMap((o) => o.inputs)
    expect(lines.reduce((a, i) => a.plus(i.cost ?? 0), new Decimal(0)).toFixed()).toBe('4.0568')
    expect(Object.values(r.costByCategory).reduce((a: Decimal, v) => a.plus(v as string), new Decimal(0)).toFixed()).toBe('4.0568')
    expect(Object.values(r.kgByRule).reduce((a: Decimal, v) => a.plus(v as string), new Decimal(0)).toFixed()).toBe('3.084')
  })
})
