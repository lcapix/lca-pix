// Annualised cost (V2 Phase 3 gate; decision D3: lcpy is the test oracle).
// An investment's capital, spent over its construction years, carried
// forward to the year operation starts; its operating costs discounted back
// to that year; both spread over the operating years by the capital recovery
// factor, as lcpy computes it (lcpy calc.pyx, annualized_cost):
//
//   capex at start  = sum over construction years j of C_j x (1 + r)^(m - 1 - j)
//   opex today      = sum over operating years t of O_t x d_t
//   CRF             = r (1 + r)^n / ((1 + r)^n - 1)
//   annualised      = (capex at start + opex today) x CRF
//
// m construction years, n operating years, d_t the discount factor of year t:
// (1 + r)^-t (annual) or e^(-r t) (continuous, as lcpy's example uses), the
// first operating year undiscounted. Exact decimals at forty digits, shown to
// eight places.

import { money, toDb, type Money } from '@/lib/exact-money'

export interface AnnualisedInput {
  /** Capital by construction year, the first year first. */
  capex: string[]
  /** Operating cost by operating year, the first year first. */
  opex: string[]
  /** The discount rate, a fraction (0.05). */
  rate: string
  discount: 'annual' | 'continuous'
}

export interface Annualised {
  capex_at_start: string
  opex_today: string
  crf: string
  annualised_capex: string
  annualised_opex: string
  annualised: string
}

export function annualisedCost(a: AnnualisedInput): Annualised {
  const r = money(a.rate)!
  if (!r.greaterThan(0)) throw new Error('The discount rate is above zero.')
  const n = a.opex.length
  if (n === 0) throw new Error('At least one operating year.')
  const m = a.capex.length
  const one = money(1)!
  const capex = a.capex.reduce((s, c, j) => s.plus(money(c)!.times(one.plus(r).pow(m - 1 - j))), money(0)!)
  const factor = (t: number): Money => (a.discount === 'annual' ? one.plus(r).pow(-t) : r.times(-t).exp())
  const opex = a.opex.reduce((s, o, t) => s.plus(money(o)!.times(factor(t))), money(0)!)
  const g = one.plus(r).pow(n)
  const crf = r.times(g).div(g.minus(1))
  return {
    capex_at_start: toDb(capex)!,
    opex_today: toDb(opex)!,
    crf: toDb(crf)!,
    annualised_capex: toDb(capex.times(crf))!,
    annualised_opex: toDb(opex.times(crf))!,
    annualised: toDb(capex.plus(opex).times(crf))!,
  }
}
