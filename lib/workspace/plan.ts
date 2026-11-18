/**
 * Plan (stage F, M4 of the finish plan): "What should we change, and what will it cost and save?" One list of what-ifs
 * and projects: the site's DOE recommendations, each a dated change to the meters' quantities with its cost, saving
 * and carbon (03b: carbon = saved kWh x the grid factor + saved MMBtu x the gas factor); statuses set by people; the
 * budget chooser (best set and next best by money, carbon or NPV, searched in full: no solver service); money tracking
 * from the DOE record's costs (purchase records are not connected yet, and the screen says so).
 */
import Decimal from 'decimal.js'
import { WorkspaceError } from './files'
import { SITE_FACTORS } from './library'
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
  number: number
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
}

export function planOptions(ws: Workspace): PlanOption[] {
  const rec = ws.site.itac
  if (!rec) return []
  return rec.recommendations.map((r) => {
    const id = `itac-${r.number}`
    const conserved = (code: string) => D(r.resources.find((x) => x.code === code)?.conserved ?? 0)
    const saves = r.resources.reduce((a, x) => a.plus(D(x.savedCents ?? 0).div(100)), D(0))
    const kg = conserved('EC').times(SITE_FACTORS.gridLocation.value).plus(conserved('E2').times(SITE_FACTORS.naturalGas.value))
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

/** Every set of open options within the budget, best first by the ranking (the next best kept to show why they differ). */
export function chooseWithin(options: PlanOption[], budget: Decimal.Value, by: Rank): { best: Choice | null; next: Choice | null; considered: number } {
  const open = options.filter(isOpen)
  if (open.length > 18) throw new Error('more than 18 open options: the full search is for a small plant')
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
  return { best: sets[0] ?? null, next: sets[1] ?? null, considered: sets.length }
}

export function planAnswer(ws: Workspace, budget = '20000') {
  const options = planOptions(ws)
  const open = options.filter(isOpen)
  const done = options.filter((o) => !isOpen(o))
  const sum = (os: PlanOption[], k: 'cost' | 'savesPerYear' | 'avoidsTPerYear') => k === 'avoidsTPerYear' ? os.reduce((a, o) => a.plus(o.avoidsKgPerYear), D(0)).div(1000).toFixed(2) : os.reduce((a, o) => a.plus(o[k]), D(0)).toFixed(2)
  return {
    question: 'What should we change, and what will it cost and save?',
    options,
    open: { count: open.length, avoidsTPerYear: sum(open, 'avoidsTPerYear'), savesPerYear: sum(open, 'savesPerYear') },
    done: { count: done.length, savesPerYear: sum(done, 'savesPerYear'), avoidsTPerYear: sum(done, 'avoidsTPerYear') },
    budget,
    byMoney: chooseWithin(options, budget, 'money'),
    byCarbon: chooseWithin(options, budget, 'carbon'),
    byNpv: chooseWithin(options, budget, 'npv'),
    npvAssumption: `NPV at ${D(NPV_RATE).times(100)}% (OMB Circular A-94) over ${NPV_YEARS} years (an assumption, shown)`,
    money: {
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
