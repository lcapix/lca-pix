// The economics of an improvement (lib/forecast/finance.ts).
//
// NPV agrees with lcpy (tests/fixtures/lcpy/npv.json, made by
// scripts/oracle/lcpy_npv.py from lcpy's own compiled npv_calculation) on
// WV0661's recommendations 1 to 5 (DOE ITAC: cost once, the assessors' annual
// savings) over lcpy's example's ten years at 5%, annual and continuous.
//
// lcpy's npv_calculation_depreciation is not an oracle for loans: half of
// $1,000 borrowed at the discount rate should leave NPV at -$1,000; lcpy
// returns -$2,000, subtracting the principal where it should add it. These
// books compute it as the definition says, checked by hand.
import { describe, expect, it } from 'vitest'
import { costPerTonne, npv, npvFinanced, payback } from '@/lib/forecast/finance'
import { annualisedCost } from '@/lib/costing/annualised'
import oracle from '../../fixtures/lcpy/npv.json'

describe('NPV agrees with lcpy within 0.01% on five worked cases (two discount conventions each)', () => {
  for (const c of oracle.cases) {
    it(c.name, () => {
      const ours = Number(npv({ capex: c.capex, flows: c.flows, rate: c.rate, discount: c.discount as 'annual' | 'continuous' }).npv)
      expect(Math.abs(ours - c.lcpy_npv) / Math.abs(c.lcpy_npv)).toBeLessThan(0.0001)
    })
  }
})

describe('financing', () => {
  const p = oracle.loan_probe
  const base = { capex: [p.capex], flows: Array(p.loan_years).fill('0'), rate: p.rate, discount: 'annual' as const }
  it('a loan at the discount rate leaves NPV unchanged: -$1,000 either way', () => {
    expect(Number(npvFinanced(base).npv).toFixed(6)).toBe('-1000.000000')
    expect(Number(npvFinanced({ ...base, loan: { share: p.loan_share, rate: p.loan_rate, years: p.loan_years } }).npv).toFixed(6)).toBe('-1000.000000')
  })
  it("lcpy's loan figure is off by twice the principal ($500): recorded, not followed", () => {
    expect(p.lcpy_npv_without_loan).toBe(-1000)
    expect(Math.round(p.lcpy_npv_with_loan)).toBe(-2000)
    const ours = Number(npvFinanced({ ...base, loan: { share: p.loan_share, rate: p.loan_rate, years: p.loan_years } }).npv)
    expect(Math.round(p.lcpy_npv_with_loan - ours)).toBe(-1000)
  })
  it('tax at 21% (IRC 11(b)) on savings less straight-line depreciation over 7 years: recommendation 5 is worth $6,831.71 by hand', () => {
    const r = npvFinanced({ capex: ['473.00'], flows: Array(10).fill('1184.00'), rate: '0.05', discount: 'annual', tax: { rate: '0.21', depreciation_years: 7 } })
    expect(Number(r.npv).toFixed(8)).toBe('6831.71062187')
    expect(r.years[0]).toMatchObject({ depreciation: '67.57142857', tax: '234.45000000' })
  })
})

describe('payback, ROI, cost per tonne avoided', () => {
  it('recommendation 5: $473 for $1,184 a year, 0.3995 years, 250% a year', () => {
    expect(payback('473.00', '1184.00')).toEqual({ payback_years: '0.3995', roi_per_year: '2.5032' })
  })
  it("recommendation 1: annualised $2,068.06 less $6,612 saved, over 16.61 t of RFC West grid carbon avoided: -$273.51 a tonne (it pays)", () => {
    const ann = annualisedCost({ capex: ['15969.00'], opex: Array(10).fill('0'), rate: '0.05', discount: 'annual' }).annualised_capex
    // 39,988 kWh x 0.4154665705 kg/kWh (eGRID2023 RFC West, AR6); the demand saving avoids no energy.
    expect(costPerTonne(ann, '6612.00', '16613.677222')).toBe('-273.51')
  })
})
