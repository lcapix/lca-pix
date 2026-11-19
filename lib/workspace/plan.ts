/**
 * Plan (stage F, M4 of the finish plan; on V2's initiatives since plan 08's P2): "What should we change, and what will
 * it cost and save?" One list: every initiative the company has (an ITAC import's recommendations, or any other), each
 * with V2's budget (or latest revision), planned savings by resource and actuals; carbon avoided = saved kWh x the
 * site's grid factor + saved MMBtu x its gas factor (03b), both as V2's run applied them; statuses are V2's; the budget
 * chooser is V2's exact best set (lib/forecast/choose.ts) by money, carbon or NPV, with the next best searched in full
 * for a small plant; money tracking from the books (actuals posted against each initiative, open purchase orders).
 */
import Decimal from 'decimal.js'
import { bestSet } from '@/lib/forecast/choose'
import { WorkspaceError } from './files'
import { siteFactors } from './site'
import type { PlanStatus, Workspace } from './types'

const D = (x: Decimal.Value) => new Decimal(x)
/** ARC categories by their first digits (DOE ITAC's Assessment Recommendation Code index, itac.university/index/arc). */
const ARC: Array<[string, string]> = [
  ['2.12', 'boilers'], ['2.13', 'fuel switching'], ['2.21', 'operations'], ['2.22', 'hardware'], ['2.25', 'heat containment'],
  ['2.31', 'demand management'], ['2.32', 'power factor'], ['2.33', 'generation of power'], ['2.34', 'cogeneration'],
  ['2.41', 'motors'], ['2.42', 'air compressors'], ['2.43', 'other equipment'], ['2.44', 'lighting'], ['2.61', 'maintenance'],
  ['2.71', 'lighting'], ['2.72', 'space conditioning'], ['2.73', 'ventilation'],
]
/** The discount rate for NPV: OMB Circular A-94 (7% real, the long-standing base rate); the life is the person's assumption. */
export const NPV_RATE = '0.07'
export const NPV_YEARS = 10

export interface PlanOption {
  id: string
  /** The ITAC recommendation's number, when it is one. */
  number: number | null
  name: string
  arc: number | null
  status: PlanStatus
  touches: 'site'
  cost: string
  savesPerYear: string
  avoidsTPerYear: string
  /** The same carbon in kg at full precision: totals add these, not the rounded tonnes. */
  avoidsKgPerYear: string
  payback: string | null
  costPerTonne: string | null
  npv: string
  saved: { kwh: string; kwMonths: string; mmbtu: string }
  source: string
  /** What the books hold against it: actuals posted and open purchase orders (V2's initiative summary). */
  spent?: string
  committed?: string
}

/** The NPV rate: the company's own discount rate (V2's settings), else OMB Circular A-94's 7% real. */
export const npvRate = (ws: Workspace) => ws.company.discountRate ?? NPV_RATE

export function planOptions(ws: Workspace): PlanOption[] {
  const f = siteFactors(ws)
  if (ws.plan.initiatives) {
    const plant = ws.site.itac?.plant.id ?? ws.company.plantId ?? null
    const rate = D(npvRate(ws))
    const annuity = D(1).minus(D(1).plus(rate).pow(-NPV_YEARS)).div(rate)
    return ws.plan.initiatives.map((i: any) => {
      const ref = i.itac_ref ? String(i.itac_ref) : null
      const n = plant && ref?.startsWith(plant) && /^\d+$/.test(ref.slice(plant.length)) ? Number(ref.slice(plant.length)) : null
      const id = n != null ? `itac-${n}` : `i${i.initiative_id}`
      const qty = (code: string) => (i.savings?.lines ?? []).filter((l: any) => l.kind === 'planned' && l.resource === code).reduce((a: Decimal, l: any) => a.plus(l.quantity ?? 0), D(0))
      const saves = D(i.savings?.planned_per_year ?? 0)
      // A carrier V2 could not count adds no carbon avoided (Plan's note says why); never a zero factor taken as known.
      const kg = qty('EC').times(f.grid.value ?? 0).plus(qty('E2').times(f.gas.value ?? 0))
      const cost = D(i.budget?.total ?? i.latest_revision?.total ?? 0)
      const arc = i.arc_code == null ? null : Number(i.arc_code)
      const category = arc == null ? null : ARC.find(([p]) => String(arc).startsWith(p))?.[1] ?? 'other'
      return {
        id, number: n, name: category ? `${category} (ARC ${arc})` : String(i.initiative_name), arc,
        status: ws.plan.status[id] ?? i.status,
        touches: 'site' as const,
        cost: cost.toFixed(2), savesPerYear: saves.toFixed(2), avoidsTPerYear: kg.div(1000).toFixed(2), avoidsKgPerYear: kg.toFixed(),
        payback: saves.gt(0) ? cost.div(saves).toFixed(2) : null,
        costPerTonne: kg.gt(0) ? cost.div(kg.div(1000)).toFixed(2) : null,
        npv: saves.times(annuity).minus(cost).toFixed(2),
        saved: { kwh: qty('EC').toFixed(), kwMonths: qty('ED').toFixed(), mmbtu: qty('E2').toFixed() },
        source: String(i.source),
        spent: D(i.actual?.total ?? 0).toFixed(2), committed: D(i.committed ?? 0).toFixed(2),
      }
    })
  }
  const rec = ws.site.itac
  if (!rec) return []
  return rec.recommendations.map((r) => {
    const id = `itac-${r.number}`
    const conserved = (code: string) => D(r.resources.find((x) => x.code === code)?.conserved ?? 0)
    const saves = r.resources.reduce((a, x) => a.plus(D(x.savedCents ?? 0).div(100)), D(0))
    const kg = conserved('EC').times(f.grid.value ?? 0).plus(conserved('E2').times(f.gas.value ?? 0))
    const cost = D(r.costCents ?? 0).div(100)
    const annuity = D(1).minus(D(1).plus(NPV_RATE).pow(-NPV_YEARS)).div(NPV_RATE)
    const category = ARC.find(([p]) => String(r.arc ?? '').startsWith(p))?.[1] ?? 'other'
    return {
      id, number: r.number, name: `${category} (ARC ${r.arc})`, arc: r.arc,
      status: ws.plan.status[id] ?? (r.implemented ? 'completed' : 'candidate'),
      touches: 'site',
      cost: cost.toFixed(2), savesPerYear: saves.toFixed(2), avoidsTPerYear: kg.div(1000).toFixed(2), avoidsKgPerYear: kg.toFixed(),
      payback: saves.gt(0) ? cost.div(saves).toFixed(2) : null,
      costPerTonne: kg.gt(0) ? cost.div(kg.div(1000)).toFixed(2) : null,
      npv: saves.times(annuity).minus(cost).toFixed(2),
      saved: { kwh: conserved('EC').toFixed(), kwMonths: conserved('ED').toFixed(), mmbtu: conserved('E2').toFixed() },
      source: `DOE ITAC ${rec.plant.id}, ${r.row}`,
    }
  })
}

const isOpen = (o: PlanOption) => o.status !== 'completed' && o.status !== 'cancelled'

export type Rank = 'money' | 'carbon' | 'npv'
export interface Choice { ids: string[]; cost: string; savesPerYear: string; avoidsTPerYear: string; npv: string }

const choice = (picked: PlanOption[]): Choice => ({
  ids: picked.map((o) => o.id), cost: picked.reduce((a, o) => a.plus(o.cost), D(0)).toFixed(2),
  savesPerYear: picked.reduce((a, o) => a.plus(o.savesPerYear), D(0)).toFixed(2),
  avoidsTPerYear: picked.reduce((a, o) => a.plus(o.avoidsKgPerYear), D(0)).div(1000).toFixed(2),
  npv: picked.reduce((a, o) => a.plus(o.npv), D(0)).toFixed(2),
})

/**
 * The best set of open options within the budget by the ranking: V2's exact chooser (whole cents for money and NPV,
 * whole kg for carbon). The next best, to show why they differ, is searched in full for up to 18 open options.
 */
export function chooseWithin(options: PlanOption[], budget: Decimal.Value, by: Rank): { best: Choice | null; next: Choice | null; considered: number } {
  const open = options.filter(isOpen)
  const value = (o: PlanOption) => (by === 'money' ? D(o.savesPerYear).times(100) : by === 'carbon' ? D(o.avoidsKgPerYear) : D(o.npv).times(100)).round().toNumber()
  const picked = bestSet(open.map((o) => ({ id: o.id, cost: D(o.cost).times(100).round().toNumber(), value: value(o) })), D(budget).times(100).floor().toNumber())
  const best = picked.chosen.length ? choice(open.filter((o) => picked.chosen.includes(o.id))) : null
  if (open.length > 18) return { best, next: null, considered: 0 }
  const sets: Choice[] = []
  for (let mask = 1; mask < 1 << open.length; mask++) {
    const picked = open.filter((_, i) => mask & (1 << i))
    const cost = picked.reduce((a, o) => a.plus(o.cost), D(0))
    if (cost.gt(budget)) continue
    sets.push({
      ids: picked.map((o) => o.id), cost: cost.toFixed(2),
      savesPerYear: picked.reduce((a, o) => a.plus(o.savesPerYear), D(0)).toFixed(2),
      avoidsTPerYear: picked.reduce((a, o) => a.plus(o.avoidsKgPerYear), D(0)).div(1000).toFixed(2),
      npv: picked.reduce((a, o) => a.plus(o.npv), D(0)).toFixed(2),
    })
  }
  const key = (c: Choice) => D(by === 'money' ? c.savesPerYear : by === 'carbon' ? c.avoidsTPerYear : c.npv)
  sets.sort((a, b) => key(b).comparedTo(key(a)) || D(a.cost).comparedTo(b.cost))
  const same = (c: Choice) => best != null && c.ids.length === best.ids.length && c.ids.every((x) => best.ids.includes(x))
  return { best, next: sets.find((c) => !same(c)) ?? null, considered: sets.length }
}

export function planAnswer(ws: Workspace, budget = '20000') {
  const options = planOptions(ws)
  const open = options.filter(isOpen)
  const done = options.filter((o) => !isOpen(o))
  const sum = (os: PlanOption[], k: 'cost' | 'savesPerYear' | 'avoidsTPerYear') => k === 'avoidsTPerYear' ? os.reduce((a, o) => a.plus(o.avoidsKgPerYear), D(0)).div(1000).toFixed(2) : os.reduce((a, o) => a.plus(o[k]), D(0)).toFixed(2)
  return {
    question: 'What should we change, and what will it cost and save?',
    ...(siteFactors(ws).grid.value ? {} : { carbonNote: `electricity's carbon avoided is ${siteFactors(ws).grid.label}` }),
    options,
    open: { count: open.length, avoidsTPerYear: sum(open, 'avoidsTPerYear'), savesPerYear: sum(open, 'savesPerYear') },
    done: { count: done.length, savesPerYear: sum(done, 'savesPerYear'), avoidsTPerYear: sum(done, 'avoidsTPerYear') },
    budget,
    byMoney: chooseWithin(options, budget, 'money'),
    byCarbon: chooseWithin(options, budget, 'carbon'),
    byNpv: chooseWithin(options, budget, 'npv'),
    npvAssumption: ws.company.discountRate
      ? `NPV at the company's discount rate, ${D(ws.company.discountRate).times(100)}%, over ${NPV_YEARS} years (an assumption, shown)`
      : `NPV at ${D(NPV_RATE).times(100)}% (OMB Circular A-94; the company has set no discount rate) over ${NPV_YEARS} years (an assumption, shown)`,
    money: ws.plan.initiatives
      ? {
          approved: sum(options.filter((o) => ['approved', 'in_progress', 'completed'].includes(o.status)), 'cost'),
          spent: options.reduce((a, o) => a.plus(o.spent ?? 0), D(0)).toFixed(2),
          committed: options.reduce((a, o) => a.plus(o.committed ?? 0), D(0)).toFixed(2),
          note: 'costs are the initiatives\' budgets; spent is what the books hold against them (actuals posted), committed their open purchase orders',
        }
      : {
          approved: sum(options.filter((o) => ['approved', 'in_progress', 'completed'].includes(o.status)), 'cost'),
          spent: sum(done, 'cost'),
          note: "costs are the DOE record's implementation costs; purchase orders and bills are not connected yet",
        },
  }
}

export function setStatus(ws: Workspace, id: string, status: PlanStatus) {
  if (!planOptions(ws).some((o) => o.id === id)) throw new WorkspaceError(`no plan option ${id}`)
  ws.plan.status[id] = status
}
