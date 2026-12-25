/**
 * Plan (Stage 5, answer 2): "What should we change, and what will it cost and save?" One list: every cut the company
 * has (an assessment's recommendations file, an ITAC workbook's import, or one typed in plain units), each from V2's
 * initiatives: its implementation cost (budget, or latest revision), what it saves a year by resource with the $ its
 * source states, and its in-service date. Carbon avoided is the change engine's (lib/forecast/changes.ts): each saved
 * kWh or MMBtu times the factor the emission run picks for the site (its grid region, the fuel, today); never a
 * figure the source did not give, never a fixed factor. Each cut says what it moves: the site's reporting year and the
 * forecast's year by the same kg. Statuses are V2's; the budget chooser is V2's exact best set (lib/forecast/choose.ts)
 * by money, carbon or NPV, with the next best searched in full for a small plant; money from the books.
 */
import Decimal from 'decimal.js'
import { bestSet } from '@/lib/forecast/choose'
import { D as X, cutIn, cutKg, isOnce, isReuse, lineCarbon, yearShare, type Exact } from '@/lib/forecast/changes'
import { arcLabel } from '@/lib/forecast/itac-codes'
import { unitWords } from '@/lib/intake/rules'
import { cutVerdict, type CutVerdict } from '@/lib/forecast/check'
import { WorkspaceError } from './files'
import { forecastCuts, forecastYear, optionId } from './forecast'
import type { PlanStatus, Workspace } from './types'
import { wholeOf } from './products'

const D = (x: Decimal.Value) => new Decimal(x)
/** The discount rate for NPV: OMB Circular A-94 (7% real, the long-standing base rate); the life is the person's assumption. */
export const NPV_RATE = '0.07'
export const NPV_YEARS = 10

export interface PlanOption {
  id: string
  /** ITAC's recommendation number, when it is one. */
  number: number | null
  name: string
  /** Where the name's words are from: ITAC's page for the ARC code (its wording, or "ITAC recommendation <code>"). */
  nameSource: string | null
  /** ARC as ITAC writes it, four places ("2.4146"). */
  arc: string | null
  status: PlanStatus
  touches: 'site'
  /** The implementation cost; null when its source gives none ("not given", fault 5, doc 14 R0): never read as $0. */
  cost: string | null
  /** $ a year: every saving a year as its source states it, personnel changes (R1) included; never a one-time amount. */
  savesPerYear: string
  /** A one-time amount (R6, revenue or avoided cost), once; null when it has none. */
  oneTime: string | null
  avoidsTPerYear: string
  /** The same carbon in kg, exact: totals add these, not the rounded tonnes. */
  avoidsKgPerYear: string
  /** T7: why its carbon is not known, for a cut that came from a suggestion: shown in place of a zero. */
  carbonWhy?: string
  payback: string | null
  costPerTonne: string | null
  /** Null when the cost is not given: there is no cost to weigh. */
  npv: string | null
  saved: { kwh: string; kwMonths: string; mmbtu: string }
  source: string
  /** Where it was read (a file and its row), when it came from a file. */
  row: string | null
  /** The first day it saves; null when none is given (the forecast then counts it from 1 January). */
  inService: string | null
  /** Each thing it saves a year: units, $ as its source states, and its carbon with the factor it was counted at. */
  lines: Array<{ code: string; words: string; quantity: string | null; unit: string | null; saved: string; method: string; kg: string | null; trace: string }>
  /** What one cut moves, by the same kg: the site's reporting year and the forecast's first year (in service from its date). */
  effect: { site: { year: number; before: string; after: string } | null; forecast: { year: number; before: string; after: string } | null; product: ProductEffect[] }
  /** T1: whether the bills since it went into service show it; null when it is not in service. */
  seen?: CutVerdict | null
  /** What the books hold against it: actuals posted and open purchase orders (V2's initiative summary). */
  spent?: string
  committed?: string
}

/**
 * What one cut moves on a product made at the site: the product's share of the site's bills (Stage 4's shares run, the
 * "made" key) less the cut's kg at the same share, per unit when the records give the unit, else the share whole.
 */
export interface ProductEffect {
  product: string
  year: number
  /** The units made and their unit as the records give it; unit null when they give none. */
  units: string
  unit: string | null
  /** The unit as the screen says it ("thousand feet (the records do not say linear or square)"). */
  unitWords: string | null
  /** The cut's kg that reaches this product (all of it for the one product made at the site). */
  kg: string
  /** Per unit, to 10 places as the product carries it; null when the unit is missing. */
  perUnit: { before: string; after: string; drop: string } | null
  /** The share whole when there is no per-unit figure. */
  whole: { before: string; after: string } | null
  why: string | null
}

/** The NPV rate: the company's own discount rate (V2's settings), else OMB Circular A-94's 7% real. */
export const npvRate = (ws: Workspace) => ws.company.discountRate ?? NPV_RATE

const fix = (x: Exact, dp: number) => x.toDecimalPlaces(dp).toFixed(dp)

/**
 * The site's own place in the reporting year's shares run (a site place goes by its site's name). A cut names no line,
 * so it sits at the site's place; its kg reaches the products there by the run's key, and the rest stays the remainder.
 */
function siteShares(ws: Workspace) {
  const runs = (ws.site.shares ?? []).filter((r) => ws.site.year == null || r.year === ws.site.year)
  const name = ws.facility?.name
  return runs.find((r) => name != null && r.placeName === name) ?? (runs.length === 1 ? runs[0] : null)
}

function productEffect(ws: Workspace, cutKgAtSite: Exact): ProductEffect[] {
  const run = siteShares(ws)
  if (!run) return []
  // The cut's exact kg shared as the run shares the site's carbon: by each line's carbon key (R5a: the kWh its steps take,
  // kgKey), else its key quantity (a run before R5a shares by units made). The remainder takes part only when it carries
  // a key, such as hours the routings do not explain.
  // F3 (2026-12-10 walkthrough): "before" per unit is the product's own figure as Products gives it (its parts, its steps
  // and its share of the site), not its share of the site's rest alone divided by units: Plan showed 8.19 kg a piece
  // for a product Products shows at 12.201. After is that less the cut's exact part per unit made, rounded once.
  const weights = run.lines.map((l) => X((l.kgKey ? l.kgKey.quantity : l.keyQuantity) ?? 0))
  const total = weights.reduce((a, w) => a.plus(w), X(0))
  const parts = weights.map((w) => (total.gt(0) ? cutKgAtSite.times(w).div(total) : X(0)))
  return run.lines.flatMap((l, k) => (l.name == null ? [] : [{ l, kg: parts[k] }])).map(({ l, kg }) => {
    const product = ws.products.find((p) => (l.itemId != null && p.id === String(l.itemId)) || p.name.trim().toLowerCase() === String(l.name).trim().toLowerCase())
    const whole = product ? wholeOf(ws, product) : null
    // Per unit only when the records give the unit (as before); the product's own figure then replaces its share alone.
    const qty = X(l.keyQuantity ?? 0)
    const known = l.keyUnit != null && qty.gt(0)
    const per = (x: Exact) => x.div(qty).toDecimalPlaces(10).toFixed()
    const ownPer = whole?.perOneKg != null ? X(whole.perOneKg) : null
    const before = X(l.exactKg ?? l.kg), after = before.minus(kg)
    return {
      product: String(l.name), year: run.year, units: qty.toFixed(), unit: l.keyUnit, unitWords: unitWords(l.keyUnit), kg: fix(kg, 3),
      perUnit: known
        ? ownPer
          ? { before: ownPer.toFixed(), after: ownPer.minus(kg.div(qty)).toDecimalPlaces(10).toFixed(), drop: per(kg) }
          : { before: per(before), after: per(after), drop: per(kg) }
        : null,
      whole: known ? null : { before: fix(before, 3), after: fix(after, 3) },
      why: known ? (ownPer ? null : "the product's own figure cannot be worked out, so this is its share of the site's rest alone") : `the records give no unit for the ${qty.toNumber().toLocaleString('en-US')} made: the cut lowers its share whole, not per unit`,
    }
  })
}

export function planOptions(ws: Workspace): PlanOption[] {
  const base = ws.forecast.base
  const now = base?.factors.now ?? {}
  const siteFactors = base?.factors.site ?? now
  const rate = D(npvRate(ws))
  const annuity = D(1).minus(D(1).plus(rate).pow(-NPV_YEARS)).div(rate)
  const cuts = forecastCuts(ws)
  // The two "before" figures every cut is measured against: the site's reporting year as Site counts it (scope 1 and
  // location-based scope 2), and the forecast's first year with the cuts done.
  const e = ws.site.emissions
  // Site's year exact (its lines' exact carbon, site-books.ts), so it is rounded once here as on Site.
  const siteKg = e ? (e.exactKg != null ? X(e.exactKg) : X(e.scope1Kg).plus(e.scope2LocationKg)) : null
  const fyKg = base?.streams.length ? forecastYear(ws, base.year, cuts.done).total.kg : null
  return cuts.all.map((c) => {
    const i = c.i
    const ref = i.itac_ref ? String(i.itac_ref) : null
    const n = ref && /^[A-Z]{2}\d{6}$/.test(ref) ? Number(ref.slice(-2)) : null
    const label = i.arc_code == null ? null : arcLabel(i.arc_code)
    const qty = (unit: string) => c.lines.filter((l) => l.unit === unit && l.quantity != null).reduce((a, l) => a.plus(l.quantity!), X(0))
    const saves = c.lines.filter((l) => !isOnce(l.code)).reduce((a, l) => a.plus(l.saved), X(0))
    const once = c.lines.filter((l) => isOnce(l.code))
    const oneTime = once.reduce((a, l) => a.plus(l.saved), X(0))
    // T7: a chemical used again saves kg no factor of the site's counts: the kg its suggestion was worked at (scope 3, so
    // not in the site's year or the forecast's).
    const reuse = c.lines.some((l) => isReuse(l.code)), suggested = i.suggested as { kg: string | null; why: string | null } | null | undefined
    const kg = cutKg(c, now).kg.plus(reuse ? suggested?.kg ?? 0 : 0)
    const given = i.budget?.total ?? i.latest_revision?.total ?? null
    const cost = given == null ? null : X(given)
    const done = c.status === 'completed' || c.status === 'cancelled'
    // A cut is measured alone, whole year at the site (ITAC estimates each alone), from its in-service date in the forecast.
    // Each "after" is its exact "before" less the cut's exact kg, rounded once as shown (answer set, 2026-12-03: GT1003 cut
    // 2 leaves 2,006,627.827, never .828, which subtracts the rounded cut from the rounded whole). Two shown figures can
    // then differ by a gram more or less than the cut shown, the rule's own consequence.
    const atSite = cutKg(c, siteFactors).kg
    const siteAfter = siteKg ? siteKg.minus(atSite) : null
    const fyAfter = fyKg && base ? (done ? fyKg : fyKg.minus(cutIn(c, yearShare(c, base.year), now).kg)) : null
    return {
      id: c.id, number: n,
      // An ITAC recommendation goes by ITAC's own wording for its ARC code (lib/forecast/itac-codes.ts), with the page it is
      // from; a code with no wording there is "ITAC recommendation <code>". Never a builder's words.
      name: n != null && label ? label.words : String(i.initiative_name),
      nameSource: n != null && label ? label.source : null,
      arc: i.arc_code == null ? null : X(i.arc_code).toFixed(4), status: c.status as PlanStatus, touches: 'site' as const,
      cost: cost == null ? null : cost.toFixed(2), savesPerYear: fix(saves, 2), oneTime: once.length ? fix(oneTime, 2) : null,
      avoidsTPerYear: fix(kg.div(1000), 3), avoidsKgPerYear: kg.toString(),
      ...(suggested && suggested.kg == null && kg.isZero() ? { carbonWhy: suggested.why ?? 'its carbon is not known' }
        : c.lines.length && c.lines.every((l) => l.code === 'U1') ? { carbonWhy: 'the report gives its $ but not the kWh or gas saved' } : {}),
      payback: cost != null && saves.gt(0) ? fix(cost.div(saves), 2) : null,
      costPerTonne: cost != null && kg.gt(0) ? fix(cost.div(kg.div(1000)), 2) : null,
      // A one-time amount counts once, at the start, with the cost; the yearly saving over the life at the rate.
      npv: cost == null ? null : D(saves.toString()).times(annuity).plus(fix(oneTime, 2)).minus(cost.toString()).toFixed(2),
      saved: { kwh: qty('kWh').toString(), kwMonths: qty('kW-month').toString(), mmbtu: qty('MMBtu').toString() },
      source: String(i.source), row: i.description ? String(i.description) : null, inService: c.inService,
      lines: c.lines.map((l) => {
        if (isReuse(l.code)) return { ...l, kg: null, trace: `${l.words}: ${suggested?.kg != null ? `part of ${X(suggested.kg).toDecimalPlaces(3).toNumber().toLocaleString('en-US')} kg CO2e a year outside the site (scope 3)` : 'carbon not known'}` }
        const x = lineCarbon(l, now); return { ...l, kg: x.kg, trace: x.trace }
      }),
      effect: {
        site: siteKg && siteAfter && ws.site.year != null ? { year: ws.site.year, before: fix(siteKg, 3), after: fix(siteAfter, 3) } : null,
        forecast: fyKg && fyAfter && base ? { year: base.year, before: fix(fyKg, 3), after: fix(fyAfter, 3) } : null,
        product: productEffect(ws, atSite),
      },
      seen: base && ['approved', 'in_progress', 'completed'].includes(c.status) ? cutVerdict(base, c) : null,
      spent: X(i.actual?.total ?? 0).toFixed(2), committed: X(i.committed ?? 0).toFixed(2),
    }
  })
}

const isOpen = (o: PlanOption) => o.status !== 'completed' && o.status !== 'cancelled'

export type Rank = 'money' | 'carbon' | 'npv'
export interface Choice { ids: string[]; cost: string; savesPerYear: string; avoidsTPerYear: string; avoidsKgPerYear: string; npv: string }

const choice = (picked: PlanOption[]): Choice => ({
  ids: picked.map((o) => o.id), cost: picked.reduce((a, o) => a.plus(o.cost ?? 0), D(0)).toFixed(2),
  savesPerYear: picked.reduce((a, o) => a.plus(o.savesPerYear), D(0)).toFixed(2),
  avoidsTPerYear: picked.reduce((a, o) => a.plus(o.avoidsKgPerYear), X(0)).div(1000).toFixed(3),
  avoidsKgPerYear: picked.reduce((a, o) => a.plus(o.avoidsKgPerYear), X(0)).toString(),
  npv: picked.reduce((a, o) => a.plus(o.npv ?? 0), D(0)).toFixed(2),
})

/**
 * The best set of open options within the budget by the ranking: V2's exact chooser (whole cents for money and NPV,
 * whole kg for carbon). The next best, to show why they differ, is searched in full for up to 18 open options.
 */
export function chooseWithin(options: PlanOption[], budget: Decimal.Value, by: Rank): { best: Choice | null; next: Choice | null; considered: number } {
  // A cut whose cost is not given cannot be weighed against a budget: the chooser leaves it out (fault 5, doc 14 R0).
  const open = options.filter((o) => isOpen(o) && o.cost != null)
  const value = (o: PlanOption) => (by === 'money' ? D(o.savesPerYear).times(100) : by === 'carbon' ? D(o.avoidsKgPerYear) : D(o.npv!).times(100)).round().toNumber()
  const picked = bestSet(open.map((o) => ({ id: o.id, cost: D(o.cost!).times(100).round().toNumber(), value: value(o) })), D(budget).times(100).floor().toNumber())
  const best = picked.chosen.length ? choice(open.filter((o) => picked.chosen.includes(o.id))) : null
  if (open.length > 18) return { best, next: null, considered: 0 }
  const sets: Choice[] = []
  for (let mask = 1; mask < 1 << open.length; mask++) {
    const picked = open.filter((_, i) => mask & (1 << i))
    if (picked.reduce((a, o) => a.plus(o.cost!), D(0)).gt(budget)) continue
    sets.push(choice(picked))
  }
  const key = (c: Choice) => D(by === 'money' ? c.savesPerYear : by === 'carbon' ? c.avoidsTPerYear : c.npv)
  sets.sort((a, b) => key(b).comparedTo(key(a)) || D(a.cost).comparedTo(b.cost))
  const same = (c: Choice) => best != null && c.ids.length === best.ids.length && c.ids.every((x) => best.ids.includes(x))
  // The best set plus cuts that add nothing by the ranking (a one-time amount only, ranked by money) is not a choice.
  const adds = (c: Choice) => best != null && best.ids.every((x) => c.ids.includes(x)) && key(c).eq(key(best))
  return { best, next: sets.find((c) => !same(c) && !adds(c)) ?? null, considered: sets.length }
}

/** Recommendations files read and confirmed whose cuts are not in the plan yet: Plan offers to put them in. */
function waitingFiles(ws: Workspace) {
  return ws.files
    .filter((f) => String(f.result.kind.value) === 'recommendations' && f.result.status !== 'held' && !f.result.asked.length && !f.books)
    .map((f) => ({ id: f.id, name: f.name, cuts: Number(f.result.read.values.recommendations ?? 0) }))
}

export function planAnswer(ws: Workspace, budget = '20000') {
  const options = planOptions(ws)
  const open = options.filter(isOpen)
  const done = options.filter((o) => !isOpen(o))
  const kgOf = (os: PlanOption[]) => os.reduce((a, o) => a.plus(o.avoidsKgPerYear), X(0)).toString()
  const sum = (os: PlanOption[], k: 'cost' | 'savesPerYear' | 'avoidsTPerYear') => k === 'avoidsTPerYear' ? X(kgOf(os)).div(1000).toFixed(3) : os.reduce((a, o) => a.plus(o[k] ?? 0), D(0)).toFixed(2)
  // Open cuts whose cost no source gives: in the plan and its carbon, out of the budget choice (fault 5, doc 14 R0).
  const unpriced = open.filter((o) => o.cost == null)
  const elec = ws.forecast.base?.factors.now.electricity
  const notCounted = [...new Set(options.flatMap((o) => o.lines.filter((l) => l.quantity != null && l.kg == null && !isReuse(l.code)).map((l) => l.trace)))]
  // When the site's year reaches no product (nothing made, or units that differ), a cut lowers its remainder: say why.
  const run = siteShares(ws)
  const productNote = run && !run.lines.some((l) => l.name != null) ? `a cut reaches no product: ${run.lines.find((l) => l.name == null)?.reason ?? ''}` : null
  return {
    question: 'What should we change, and what will it cost and save?',
    ...(elec && 'reason' in elec ? { carbonNote: `electricity saved is not counted as carbon: ${elec.reason}` } : {}),
    ...(notCounted.length ? { notCounted } : {}),
    ...(productNote ? { productNote } : {}),
    waiting: waitingFiles(ws),
    options,
    open: { count: open.length, avoidsTPerYear: sum(open, 'avoidsTPerYear'), avoidsKgPerYear: kgOf(open), savesPerYear: sum(open, 'savesPerYear') },
    done: { count: done.length, savesPerYear: sum(done, 'savesPerYear'), avoidsTPerYear: sum(done, 'avoidsTPerYear'), avoidsKgPerYear: kgOf(done) },
    // ITAC estimates each cut alone: a total of several is an upper reference, not a combined result.
    alone: 'Each cut is estimated alone, as the assessors give it: the total of several is an upper reference, not what they save together.',
    budget,
    ...(unpriced.length ? { unpricedNote: `${unpriced.map((o) => (o.number != null ? `#${o.number}` : o.name)).join(', ')}: no implementation cost given, so ${unpriced.length === 1 ? 'it is' : 'they are'} left out of the budget choice and NPV; ${unpriced.length === 1 ? 'its' : 'their'} carbon is counted` } : {}),
    byMoney: chooseWithin(options, budget, 'money'),
    byCarbon: chooseWithin(options, budget, 'carbon'),
    byNpv: chooseWithin(options, budget, 'npv'),
    npvAssumption: ws.company.discountRate
      ? `NPV at the company's discount rate, ${D(ws.company.discountRate).times(100)}%, over ${NPV_YEARS} years (an assumption, shown); a one-time amount counts once, at the start`
      : `NPV at ${D(NPV_RATE).times(100)}% (OMB Circular A-94; the company has set no discount rate) over ${NPV_YEARS} years (an assumption, shown); a one-time amount counts once, at the start`,
    money: {
      approved: sum(options.filter((o) => ['approved', 'in_progress', 'completed'].includes(o.status)), 'cost'),
      spent: options.reduce((a, o) => a.plus(o.spent ?? 0), D(0)).toFixed(2),
      committed: options.reduce((a, o) => a.plus(o.committed ?? 0), D(0)).toFixed(2),
      note: 'Costs are the cuts\' implementation costs; spent is what the books hold against them (actuals posted), committed their open purchase orders',
    },
  }
}

export function setStatus(ws: Workspace, id: string, status: PlanStatus) {
  if (!(ws.plan.initiatives ?? []).some((i: any) => optionId(ws, i) === id)) throw new WorkspaceError(`no plan option ${id}`)
  ws.plan.status[id] = status
}

/** The initiative behind an option id (for writes that go straight to the books: an in-service date). */
export function initiativeOf(ws: Workspace, id: string): number {
  const i = (ws.plan.initiatives ?? []).find((x: any) => optionId(ws, x) === id)
  if (!i) throw new WorkspaceError(`no plan option ${id}`)
  return Number(i.initiative_id)
}
