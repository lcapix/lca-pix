// Annualised cost (lib/costing/annualised.ts) against lcpy, the test oracle
// (decision D3): tests/fixtures/lcpy/annualised.json holds lcpy's own answers
// (its compiled cost_calculation_time_series and annualized_cost), made by
// scripts/oracle/lcpy_annualised.py on published inputs: lcpy's LCC example,
// IRS Pub 946's office furniture, WV0661's energy (DOE ITAC). The Phase 3
// gate: agreement within 0.01%.
import { describe, expect, it } from 'vitest'
import { annualisedCost } from '@/lib/costing/annualised'
import oracle from '../../fixtures/lcpy/annualised.json'

const within = (ours: string, theirs: number) => (theirs === 0 ? Number(ours) === 0 : Math.abs(Number(ours) - theirs) / Math.abs(theirs))

describe('annualised cost agrees with lcpy within 0.01%', () => {
  for (const c of oracle.cases) {
    it(c.name, () => {
      const ours = annualisedCost({ capex: c.capex, opex: c.opex, rate: c.rate, discount: c.discount as 'annual' | 'continuous' })
      for (const k of ['annualised_capex', 'annualised_opex', 'annualised'] as const) {
        const d = within(ours[k], c.lcpy[k])
        expect(d === true || (typeof d === 'number' && d < 0.0001), `${k}: ours ${ours[k]}, lcpy ${c.lcpy[k]}`).toBe(true)
      }
    })
  }

  it("by hand: $10,000 over seven years at 5% is $1,728.20 a year (CRF 0.17281982)", () => {
    const r = annualisedCost({ capex: ['10000'], opex: ['0'], rate: '0.05', discount: 'annual' })
    expect(r.crf).toBe('1.05000000')
    const seven = annualisedCost({ capex: ['10000'], opex: Array(7).fill('0'), rate: '0.05', discount: 'annual' })
    expect([seven.crf, Number(seven.annualised_capex).toFixed(2)]).toEqual(['0.17281982', '1728.20'])
  })
})
