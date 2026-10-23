// The economics of an improvement (V2 Phase 6; ARCHITECTURE.md 7; decision
// D3: lcpy is the test oracle). Exact decimals at forty digits.
//
//   NPV        -sum of capital in construction year j x d(j)
//              + sum of net flows (savings - operating cost) in operating
//                year t x d(m + t)
//   with a loan: the share of capital borrowed comes in at the start, and
//              the annuity that repays it (rate, years) goes out from the
//              first operating year: a loan at the discount rate leaves NPV
//              unchanged
//   with tax:  tax on (net flow - depreciation - interest) when above zero;
//              depreciation straight line over its years from the first
//              operating year
//   payback    implementation cost / annual saving
//   ROI        annual saving / implementation cost
//   cost per tonne avoided   (annualised cost - annual saving) / tonnes a
//              year; negative when it saves money on every tonne
//
// d(y) = (1 + r)^-y, or e^(-r y) as lcpy's example uses; m construction
// years; the first operating year sits at m, as lcpy places it.
//
// lcpy agrees on NPV and annualised cost. Its NPV with depreciation and a
// loan does not: it subtracts the loan's principal where it should add it,
// puts every year's depreciation in one year, and taxes a mix of discounted
// and undiscounted figures (shown by tests/lib/forecast/finance.test.ts on
// lcpy's own output); this module computes them as above, checked by hand.

import { money, toDb, type Money } from '@/lib/exact-money'

export interface Flows {
  /** Capital by construction year, the first year first. */
  capex: string[]
  /** Net flow by operating year (savings less operating cost), the first year first. */
  flows: string[]
  rate: string
  discount: 'annual' | 'continuous'
}

const one = () => money(1)!
const zero = () => money(0)!

export function factor(rate: Money, y: number, discount: 'annual' | 'continuous'): Money {
  return discount === 'annual' ? one().plus(rate).pow(-y) : rate.times(-y).exp()
}

export function npv(f: Flows): { npv: string; pv_capex: string; pv_flows: string } {
  const r = money(f.rate)!
  const m = f.capex.length
  const pvCapex = f.capex.reduce((t, c, j) => t.plus(money(c)!.times(factor(r, j, f.discount))), zero())
  const pvFlows = f.flows.reduce((t, c, i) => t.plus(money(c)!.times(factor(r, m + i, f.discount))), zero())
  return { npv: toDb(pvFlows.minus(pvCapex))!, pv_capex: toDb(pvCapex)!, pv_flows: toDb(pvFlows)! }
}

/** The annuity that repays `principal` over `years` at `rate`: payment, and each year's interest and principal. */
export function amortise(principal: Money, rate: Money, years: number) {
  const g = one().plus(rate).pow(years)
  const payment = rate.isZero() ? principal.div(years) : principal.times(rate).times(g).div(g.minus(1))
  let remaining = principal
  const rows: Array<{ year: number; payment: Money; interest: Money; principal: Money; remaining: Money }> = []
  for (let i = 0; i < years; i++) {
    const interest = remaining.times(rate)
    const paid = payment.minus(interest)
    remaining = remaining.minus(paid)
    rows.push({ year: i, payment, interest, principal: paid, remaining })
  }
  return { payment, rows }
}

export interface Financed extends Flows {
  /** The share of capital borrowed, its rate and its years. */
  loan?: { share: string; rate: string; years: number } | null
  /** Tax on profit, and the years capital depreciates over (straight line). */
  tax?: { rate: string; depreciation_years: number } | null
}

/** NPV to the owner, with financing and tax as above; each year's parts shown. */
export function npvFinanced(f: Financed) {
  const r = money(f.rate)!
  const m = f.capex.length
  const capital = f.capex.reduce((t, c) => t.plus(money(c)!), zero())
  const pvCapex = f.capex.reduce((t, c, j) => t.plus(money(c)!.times(factor(r, j, f.discount))), zero())
  const principal = f.loan ? capital.times(money(f.loan.share)!) : zero()
  const loan = f.loan ? amortise(principal, money(f.loan.rate)!, f.loan.years) : null
  const depreciation = f.tax ? capital.div(f.tax.depreciation_years) : zero()
  const years = Math.max(f.flows.length, loan?.rows.length ?? 0)
  let pv = principal.minus(pvCapex) // the loan comes in at the start; the capital goes out by year
  const rows = []
  for (let t = 0; t < years; t++) {
    const flow = money(f.flows[t] ?? '0')!
    const interest = loan?.rows[t]?.interest ?? zero()
    const payment = loan?.rows[t]?.payment ?? zero()
    const dep = f.tax && t < f.tax.depreciation_years ? depreciation : zero()
    const taxable = flow.minus(dep).minus(interest)
    const tax = f.tax && taxable.greaterThan(0) ? taxable.times(money(f.tax.rate)!) : zero()
    const net = flow.minus(tax).minus(payment)
    pv = pv.plus(net.times(factor(r, m + t, f.discount)))
    rows.push({ year: t, flow: toDb(flow)!, depreciation: toDb(dep)!, interest: toDb(interest)!, tax: toDb(tax)!, loan_payment: toDb(payment)!, net: toDb(net)! })
  }
  return { npv: toDb(pv)!, loan_principal: toDb(principal)!, loan_payment: loan ? toDb(loan.payment)! : null, years: rows }
}

/** Payback in years and ROI a year, from the cost and the annual saving; null when nothing is saved. */
export function payback(cost: string, annualSaving: string) {
  const c = money(cost)!
  const s = money(annualSaving)!
  return { payback_years: s.greaterThan(0) ? toDb(c.div(s), 4) : null, roi_per_year: c.greaterThan(0) ? toDb(s.div(c), 4) : null }
}

/** Cost per tonne avoided: (annualised cost - annual saving) / tonnes avoided a year. */
export function costPerTonne(annualisedCost: string, annualSaving: string, kgAvoidedPerYear: string): string | null {
  const t = money(kgAvoidedPerYear)!.div(1000)
  if (!t.greaterThan(0)) return null
  return toDb(money(annualisedCost)!.minus(money(annualSaving)!).div(t), 2)
}
