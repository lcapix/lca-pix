// An initiative's economics and the choice among them (V2 Phase 6; R6,
// finding 4). Cost is the budget in force (else the latest revision, said
// so), spent in one construction year; the inflow is the planned savings a
// year over the life asked; carbon avoided is each saved quantity times the
// factor for the facility (eGRID for kWh, EPA for MMBtu; a demand saving
// avoids no energy). Sensitivity moves each input by the same share up and
// down and ranks them by how far NPV moves.

import { z } from 'zod'
import { money, toDb, type Money } from '@/lib/exact-money'
import { BooksError, type Conn } from '@/lib/ledger/books'
import { annualisedCost } from '@/lib/costing/annualised'
import { factors, pick } from '@/lib/carbon/emissions'
import { initiativeSummary, listInitiatives } from '@/lib/projects/initiatives'
import { bestSet } from './choose'
import { costPerTonne, npvFinanced, payback } from './finance'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
const decimal = z.string().regex(/^\d+(\.\d+)?$/, 'a number such as 0.05')

export const EconomicsQuery = z
  .object({
    rate: decimal,
    years: z.number().int().min(1).max(50),
    discount: z.enum(['annual', 'continuous']).optional(),
    tax_rate: decimal.nullable().optional(),
    depreciation_years: z.number().int().min(1).max(50).nullable().optional(),
    loan_share: decimal.nullable().optional(),
    loan_rate: decimal.nullable().optional(),
    loan_years: z.number().int().min(1).max(50).nullable().optional(),
    as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    sensitivity: decimal.nullable().optional(),
  })
  .strict()

/** Saved quantities a year mapped to activities, as the emission factors know them. */
const SAVED_ACTIVITY: Readonly<Record<string, { activity: string; unit: string }>> = {
  EC: { activity: 'electricity', unit: 'kWh' },
  E2: { activity: 'naturalGas', unit: 'MMBtu' },
}

export async function initiativeEconomics(conn: Conn, orgId: number, initiativeId: number, q: z.infer<typeof EconomicsQuery>) {
  const s = await initiativeSummary(conn, orgId, initiativeId, q.as_of ?? null)
  if (!s) return null
  const basis = s.budget ?? s.latest_revision
  if (!basis) throw new BooksError('This initiative has no budget revision: there is no cost to weigh.')
  const discount = q.discount ?? 'annual'
  const cost = money(basis.total)!.minus(money(basis.rebates)!)
  const saving = money(s.savings.planned_per_year)!
  const loan = q.loan_share ? { share: q.loan_share, rate: q.loan_rate ?? q.rate, years: q.loan_years ?? q.years } : null
  const tax = q.tax_rate ? { rate: q.tax_rate, depreciation_years: q.depreciation_years ?? q.years } : null
  const value = (c: Money, sv: Money, rate: string) =>
    money(npvFinanced({ capex: [toDb(c, 2)!], flows: Array(q.years).fill(toDb(sv, 2)!), rate, discount, loan, tax }).npv)!
  const base = npvFinanced({ capex: [toDb(cost, 2)!], flows: Array(q.years).fill(toDb(saving, 2)!), rate: q.rate, discount, loan, tax })
  const annualised = annualisedCost({ capex: [toDb(cost, 2)!], opex: Array(q.years).fill('0'), rate: q.rate, discount }).annualised_capex

  // Carbon avoided a year, from the saved quantities, at the facility's factors.
  const [fac] = await rowsOf(conn, `SELECT f.region_code FROM initiatives i JOIN facilities f ON f.facility_id = i.facility_id AND f.org_id = i.org_id WHERE i.initiative_id = ? AND i.org_id = ?`, [initiativeId, orgId])
  const all = await factors(conn, orgId)
  let kg = money(0)!
  const carbon: Array<{ resource: string; quantity: string; unit: string; kg_co2e: string | null; reason: string | null }> = []
  for (const line of s.savings.lines.filter((x) => x.kind === 'planned' && x.quantity !== null)) {
    const map = SAVED_ACTIVITY[line.resource]
    if (!map || line.unit !== map.unit) {
      carbon.push({ resource: line.resource, quantity: line.quantity!, unit: line.unit!, kg_co2e: null, reason: line.resource === 'ED' ? 'a demand saving lowers the peak, not the energy: no carbon avoided' : 'no factor for this resource' })
      continue
    }
    const got = pick(all, { activity: map.activity, region: fac?.region_code ?? null, unit: map.unit, day: q.as_of ?? new Date().toISOString().slice(0, 10) })
    if ('reason' in got) {
      carbon.push({ resource: line.resource, quantity: line.quantity!, unit: line.unit!, kg_co2e: null, reason: got.reason })
      continue
    }
    const k = got.qtyFactor(money(line.quantity!)!).times(got.factor.per_unit)
    kg = kg.plus(k)
    carbon.push({ resource: line.resource, quantity: line.quantity!, unit: line.unit!, kg_co2e: toDb(k, 3), reason: null })
  }

  // Sensitivity: each input up and down by the same share; ranked by the swing in NPV.
  const share = money(q.sensitivity ?? '0.1')!
  const up = money(1)!.plus(share)
  const down = money(1)!.minus(share)
  const rate = money(q.rate)!
  const inputs = [
    { input: 'cost', low: value(cost.times(down), saving, q.rate), high: value(cost.times(up), saving, q.rate) },
    { input: 'savings a year', low: value(cost, saving.times(down), q.rate), high: value(cost, saving.times(up), q.rate) },
    { input: 'discount rate', low: value(cost, saving, toDb(rate.times(down))!), high: value(cost, saving, toDb(rate.times(up))!) },
  ]
  const sensitivity = inputs
    .map((x) => ({ input: x.input, npv_low: toDb(x.low, 2)!, npv_high: toDb(x.high, 2)!, swing: toDb(x.high.minus(x.low).abs(), 2)! }))
    .sort((a, b) => money(b.swing)!.comparedTo(money(a.swing)!))

  return {
    initiative_id: initiativeId,
    initiative_name: s.initiative_name,
    cost: toDb(cost, 2)!,
    cost_basis: s.budget ? `budget revision ${s.budget.revision}, approved ${s.budget.approved_on}` : `revision ${basis.revision}, not approved`,
    savings_per_year: toDb(saving, 2)!,
    assumptions: { rate: q.rate, years: q.years, discount, loan, tax, sensitivity_share: toDb(share, 4) },
    npv: toDb(money(base.npv)!, 2)!,
    years: base.years,
    ...payback(toDb(cost, 2)!, toDb(saving, 2)!),
    annualised_cost: toDb(money(annualised)!, 2)!,
    carbon_avoided: { kg_co2e_per_year: toDb(kg, 3)!, lines: carbon },
    cost_per_tonne_avoided: costPerTonne(annualised, toDb(saving, 2)!, toDb(kg, 6)!),
    sensitivity,
  }
}

export const ChooseBody = z
  .object({
    budget: z.union([z.string(), z.number()]),
    value: z.enum(['savings', 'npv']).optional(),
    initiative_ids: z.array(z.number().int().positive()).min(1).max(200).optional(),
    rate: decimal.optional(),
    years: z.number().int().min(1).max(50).optional(),
    as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  })
  .strict()

/** The best set under a cash budget, among the initiatives named, or every one not completed or cancelled. */
export async function chooseInitiatives(conn: Conn, orgId: number, b: z.infer<typeof ChooseBody>) {
  const budget = money(b.budget)!
  if (budget.isNegative() || budget.decimalPlaces() > 2) throw new BooksError('budget: an amount in cents.')
  const valueBy = b.value ?? 'savings'
  if (valueBy === 'npv' && (!b.rate || !b.years)) throw new BooksError('Choosing by NPV needs a rate and a life in years.')
  const all = (await listInitiatives(conn, orgId, b.as_of ?? null)).filter((i) => (b.initiative_ids ? b.initiative_ids.includes(i!.initiative_id) : !['completed', 'cancelled'].includes(i!.status)))
  if (b.initiative_ids && all.length !== b.initiative_ids.length) throw new BooksError('An initiative named is not in these books.')
  const candidates = []
  const left: Array<{ initiative_id: number; reason: string }> = []
  for (const i of all) {
    const basis = i!.budget ?? i!.latest_revision
    if (!basis) {
      left.push({ initiative_id: i!.initiative_id, reason: 'no budget revision: no cost to weigh' })
      continue
    }
    const cost = money(basis.total)!.minus(money(basis.rebates)!)
    const value = valueBy === 'savings' ? money(i!.savings.planned_per_year)! : money((await initiativeEconomics(conn, orgId, i!.initiative_id, { rate: b.rate!, years: b.years! }))!.npv)!
    candidates.push({ id: String(i!.initiative_id), cost: Number(cost.times(100).toFixed(0)), value: Number(value.times(100).toFixed(0)) })
  }
  const got = bestSet(candidates, Number(budget.times(100).toFixed(0)))
  return {
    budget: toDb(budget, 2)!,
    value_by: valueBy,
    chosen: got.chosen.map(Number).sort((a, b2) => a - b2),
    cost: toDb(money(got.cost)!.div(100), 2)!,
    value: toDb(money(got.value)!.div(100), 2)!,
    left_out: left,
  }
}
