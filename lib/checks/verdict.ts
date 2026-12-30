/**
 * CHK-1: one check service (12-target-architecture 4.3). Every check runs here and gives one verdict per object
 * (a product, an item, the site, a year, a report): it passes; it warns (the number shows, with the reason); or it
 * fails (no number, with the reason and the rows causing it). Every screen and report reads these verdicts; none works
 * out its own "ready".
 *
 *   product  mass (MOD-7), units that do not convert, routing, the tie to the company's own cost, what share of its
 *            mass the cost and the carbon figures cover (no carbon total below 95% of the weight: her yes, 2026-12-30,
 *            lib/workspace/weights.ts), and its primary share (EXP-4)
 *   item     whether the products that use it can count it: its price, its factor, its units
 *   site     the grid region (SITE-5's verdict); for the year: the days its bills' service periods cover, periods that
 *            overlap on one meter, and the same bill twice
 *
 * Pure: the facts come in (an engine result, the site's bills); nothing is read or written here.
 */
import { pricedWhole } from '@/lib/model/whole'
import Decimal from 'decimal.js'
import type { Model, ProductResult } from '@/lib/model/types'
import { gridVerdict } from '@/lib/carbon/grid-verdict'
import { sharesBoundary } from '@/lib/activity/split'
import { regionWords } from '@/lib/carbon/grid-regions'
import { primaryShare } from '@/lib/workspace/insight'
import { MASS_TOLERANCE, coverage, hasRouting, massCheck, namedSteps, type Coverage, type MassCheck } from '@/lib/workspace/plausibility'
import { latestModel, productAnswer, today } from '@/lib/workspace/products'
import { carbonReady, pct, type CarbonReady } from '@/lib/workspace/weights'
import { recordedCosts, recordedFor } from '@/lib/workspace/records'
import type { Product, Workspace } from '@/lib/workspace/types'

export type Verdict = 'passes' | 'warns' | 'fails'
export type CheckId = 'mass' | 'units' | 'routing' | 'tie' | 'cost_coverage' | 'carbon_coverage' | 'primary_share' | 'price' | 'factor' | 'region' | 'days' | 'overlap' | 'duplicate'
/** A figure a failed finding holds back: no screen shows it while the finding fails. */
export type Figure = 'cost' | 'carbon' | 'energy' | 'spend' | 'scope1' | 'scope2'

export interface Finding {
  check: CheckId
  verdict: Verdict
  /** A few words for a list cell ("mass not checked", "cost counts 18.5% of its mass"). */
  short: string
  /** The reason in full, plain words. */
  said: string
  /** The rows causing it (bills, inputs), in words. */
  rows?: string[]
  withholds?: Figure[]
}
export interface ObjectVerdict {
  object: { kind: 'product' | 'item' | 'site' | 'year' | 'report'; id: string; name: string }
  verdict: Verdict
  /** The failing reason, else the warnings in short, else that it passes. */
  said: string
  findings: Finding[]
}

const RANK: Record<Verdict, number> = { passes: 0, warns: 1, fails: 2 }
export const worst = (vs: Verdict[]): Verdict => vs.reduce<Verdict>((a, v) => (RANK[v] > RANK[a] ? v : a), 'passes')

export function verdictOf(object: ObjectVerdict['object'], findings: Finding[]): ObjectVerdict {
  const verdict = worst(findings.map((f) => f.verdict))
  const fails = findings.filter((f) => f.verdict === 'fails'), warns = findings.filter((f) => f.verdict === 'warns')
  const said = fails.length ? fails.map((f) => f.said).join(' ')
    : warns.length ? `Shown, with ${warns.length === 1 ? 'one thing' : `${warns.length} things`} to check: ${warns.map((f) => f.short).join('; ')}.`
    : 'Passes every check.'
  return { object, verdict, said, findings }
}

/** The finding that holds a figure back, if any: a screen shows no number for that figure while it fails. */
export function withheld(v: ObjectVerdict | null | undefined, figure: Figure): Finding | null {
  return v?.findings.find((f) => f.verdict === 'fails' && f.withholds?.includes(figure)) ?? null
}

const D = (x: Decimal.Value) => new Decimal(x)
/** 0.185 kg is "185 g"; 1 kg is "1 kg"; 1,534.8 kg stays kg. */
export function massWords(kg: Decimal.Value): string {
  const d = D(kg)
  if (d.abs().lt(1)) return `${d.times(1000).toDecimalPlaces(1).toFixed().replace(/\.0$/, '')} g`
  return `${d.toDecimalPlaces(3).toNumber().toLocaleString('en-US', { maximumFractionDigits: 3 })} kg`
}
const names = (xs: string[], n = 4) => `${xs.slice(0, n).join(', ')}${xs.length > n ? ` and ${xs.length - n} more` : ''}`
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
/** The first few inputs by name ("Water, 2 lines" counting as two), the rest as how many more inputs, so the two add up. */
const inputNames = (xs: string[], total: number, n = 4) => {
  const shown = xs.slice(0, n)
  const lines = shown.reduce((a, x) => a + Number(/, (\d+) lines$/.exec(x)?.[1] ?? 1), 0)
  return `${shown.join('; ')}${total > lines ? ` and ${plural(total - lines, 'more input')}` : ''}`
}

/** A not-counted reason that is a unit the engine could not convert (lib/model/engine.ts convert()). */
export const isUnitProblem = (why: string) => /cannot be expressed in|no density for|density stated .* is not more than zero|weight per piece of .* unknown|pieces per pack of .* unknown/.test(why)

// ── Products ─────────────────────────────────────────────────────────────────

type Kind = 'cost' | 'carbon'
export interface ProductVerdict extends ObjectVerdict {
  mass: MassCheck
  coverage: Coverage
  primaryShare: string | null
  /** Whether each figure is shown: not while a finding that fails holds it back (the mass check fails: both; nothing counted: that one). */
  shows: Record<Kind, boolean>
  /** Both figures shown. */
  showNumber: boolean
  /** Each figure's own verdict (G3-3): the worst of the findings about it, for the badge ("cost warns, carbon fails"). */
  figures: Record<Kind, { verdict: Verdict; said: string }>
  /** Every warning in full, for the product page. */
  warnings: string[]
  /** How much of what one weighs the carbon counts, and whether that is enough to show it; null: every part is counted. */
  ready: CarbonReady | null
  /** Beside each figure, what share of the product it covers ("185 g of the 1 kg its parts weigh (18.5%)"); null when it counts every input, or none. */
  covers: Record<Kind, string | null>
  /** The same in a few words, for a list cell ("18.5% of its mass", "24 of 37 inputs, time and energy only"). */
  coversShort: Record<Kind, string | null>
}

/** A share in words: never "0.0%" for a share that is not nothing. */
const shareWords = (share: string) => (share === '0.0' ? 'under 0.1%' : `${share}%`)

/**
 * What a figure covers, beside it (long) and in a list cell (short); null when it counts every input, or none (G3-5). By
 * mass where a counted part has a weight; else by inputs, saying why the share of the mass is not given: what it counts
 * is time and energy, or no part's weight is known.
 */
function coverOf(kind: Kind, c: Coverage): { short: string; long: string; said: string; byMass: boolean } | null {
  const n = kind === 'cost' ? c.costed : c.carboned, of = c.inputs
  // Every input counted, or nothing (labour and fees at zero carbon are not carbon counted): no words beside it.
  if (n === of || n - (kind === 'carbon' ? c.carbonFree : 0) <= 0) return null
  const share = kind === 'cost' ? c.costShare : c.carbonShare
  const kg = kind === 'cost' ? c.costKg : c.carbonKg
  const driversIn = kind === 'cost' ? c.costedDrivers : c.carbonedDrivers
  const driversOut = c.drivers - driversIn
  if (share != null && c.partsKg != null && kg != null && D(kg).gt(0)) {
    // The time and energy left out weigh nothing, so the share of the mass cannot say them: named beside it.
    const head = `${massWords(kg)} of the ${massWords(c.partsKg)} its parts weigh (${shareWords(share)})`
    const left = driversOut ? `; ${plural(driversOut, 'input')} of time and energy not counted` : ''
    const aside = c.unknownMass ? `, ${plural(c.unknownMass, 'part')} of unknown mass aside` : ''
    // All the known weight counted, with parts of no known weight beside it, is not "100.0% of its mass"; and where most
    // of the inputs have no known weight, no share of the few that do says how much of the product is counted.
    if (c.unknownMass && (share === '100.0' || c.unknownMass * 2 > of)) {
      const noWeight = `${plural(c.unknownMass, 'part')} ${c.unknownMass === 1 ? 'has' : 'have'} no weight, so the share of the whole is not known`
      return { short: `${n} of ${of} inputs`, long: `covers ${n} of ${of} inputs: ${massWords(kg)} of parts; ${noWeight}${left}`, said: `${n} of ${of} inputs: ${massWords(kg)} of parts; ${noWeight}${left}`, byMass: false }
    }
    return { short: `${shareWords(share)} of its mass${driversOut ? `, ${n} of ${of} inputs` : ''}`, long: `covers ${head}${left}`, said: `counts ${head}${aside}${left}`, byMass: true }
  }
  if (c.partsKg != null) {
    const which = driversIn === n ? 'time and energy only' : 'none of its weighed parts'
    return { short: `${n} of ${of} inputs, ${which}`, long: `covers ${n} of ${of} inputs, ${which}: none of the ${massWords(c.partsKg)} its parts weigh`, said: `${n} of ${of} inputs, ${which}: none of the ${massWords(c.partsKg)} its parts weigh`, byMass: false }
  }
  const why = c.unknownMass ? `; ${plural(c.unknownMass, 'part')} ${c.unknownMass === 1 ? 'has' : 'have'} no weight, so the share of the mass is not known` : ''
  return { short: `${n} of ${of} inputs`, long: `covers ${n} of ${of} inputs${why}`, said: `${n} of ${of} inputs${why}`, byMass: false }
}

/** What the carbon covers, against what one weighs as stated: parts of unknown weight are then in the part not counted. */
function coverStated(ready: CarbonReady | null): ReturnType<typeof coverOf> {
  if (!ready?.ready || ready.from !== 'stated' || ready.wholeKg == null) return null
  const head = `${massWords(ready.countedKg)} of the ${massWords(ready.wholeKg)} one weighs (${pct(D(ready.share!))})`
  return { short: `${pct(D(ready.share!))} of its mass`, long: `covers ${head}`, said: `counts ${head}`, byMass: true }
}

/** The carbon's share as the Weight tab says it (97.96% is "97.9%"), where it is taken of what the parts weigh. */
const asReady = (c: Coverage, ready: CarbonReady | null): Coverage => (ready?.ready && ready.from === 'parts' && ready.share != null && c.carbonShare != null ? { ...c, carbonShare: D(ready.share).times(100).toDecimalPlaces(1, Decimal.ROUND_DOWN).toFixed(1) } : c)

function coverageFinding(kind: Kind, c: Coverage, ready: CarbonReady | null = null): Finding {
  const counted = kind === 'cost' ? c.costed : c.carboned
  const missing = kind === 'cost' ? c.notCosted : c.notCarboned
  const what = kind === 'cost' ? 'a price' : 'a factor'
  const check: CheckId = kind === 'cost' ? 'cost_coverage' : 'carbon_coverage'
  const label = kind === 'cost' ? 'The cost' : 'The carbon'
  // No carbon total until 95% of the weight is counted, and what is left could not be more than 5% of the carbon.
  if (ready && !ready.ready && counted - (kind === 'carbon' ? c.carbonFree : 0) > 0) return { check, verdict: 'fails', short: ready.short, said: ready.said, rows: ready.rows, withholds: [kind] }
  if (counted === c.inputs) return { check, verdict: 'passes', short: `${kind} counts every input`, said: `${label} counts every input (${counted} of ${c.inputs}).` }
  // G3-3: nothing counted is no number, with the reason (CHK-1's fails), never a zero. Labour and fees carry no carbon by
  // definition: counted at zero, they are not carbon counted.
  const free = kind === 'carbon' ? c.carbonFree : 0
  if (counted - free <= 0) {
    const others = c.inputs - free
    // One input reads "its one input has no factor", never "none of its 1 input".
    const none = (n: number, besides: string) => n === 1 ? `its one input${besides} has no ${what.slice(2)}` : `none of its ${plural(n, 'input')}${besides} has ${what}`
    // When every input not counted says its own reason (the records give no unit, so the site's share is not divided),
    // the reason is that, not a missing price or factor.
    const own = kind === 'cost' ? c.notCostedSaid : c.notCarbonedSaid
    const said = own?.length
      ? `No ${kind} counted: ${own.join('; ')}.`
      : free
      ? `No ${kind} counted: ${none(others, ' besides labour and fees')} (labour and fees carry no carbon by definition), so no ${kind} is shown.`
      : `No ${kind} counted: ${none(c.inputs, '')}, so no ${kind} is shown.`
    return { check, verdict: 'fails', short: `no ${kind} counted`, said, rows: missing, withholds: [kind] }
  }
  const cov = coverStated(ready) ?? coverOf(kind, asReady(c, ready))!
  return {
    check, verdict: 'warns', rows: missing,
    short: `${kind} counts ${cov.short}`,
    said: cov.byMass
      ? `${label} ${cov.said}: ${counted} of ${c.inputs} inputs have ${what}. Not counted: ${inputNames(missing, c.inputs - counted)}.`
      : `${label} counts the ${cov.said.replace(/^(\d+) of (\d+) inputs/, '$1 of $2 inputs with ' + what)}. Not counted: ${inputNames(missing, c.inputs - counted)}.`,
  }
}

/** Which figure each product check is about: the mass, units and steps are about both; the tie is the cost's; the primary share the carbon's. */
const ABOUT: Partial<Record<CheckId, Kind[]>> = {
  mass: ['cost', 'carbon'], units: ['cost', 'carbon'], routing: ['cost', 'carbon'], tie: ['cost'],
  cost_coverage: ['cost'], carbon_coverage: ['carbon'], primary_share: ['carbon'],
}

/** One product's verdict on an engine result (the saved version, or a draft). `recorded` is the company's own cost. */
export function productVerdict(res: ProductResult, model: Model, name: string, recorded: { cost: number; ref: string } | null, id = res.itemId): ProductVerdict {
  const mass = massCheck(res, model, name)
  const findings: Finding[] = []
  const massShort: Record<MassCheck['status'], string> = { passes: 'mass passes', warning: 'mass off by more than 5%', fails: 'mass fails', 'not checked': 'mass not checked' }
  findings.push({
    check: 'mass', verdict: mass.status === 'passes' ? 'passes' : mass.status === 'fails' ? 'fails' : 'warns', short: massShort[mass.status], said: mass.said,
    rows: mass.rows.map((r) => (r.kg != null ? `${r.label} ${r.kg} kg` : `${r.label}: ${r.why ?? 'no mass'}`)),
    ...(mass.status === 'fails' ? { withholds: ['cost', 'carbon'] as Figure[] } : {}),
  })
  // Units the engine could not convert, anywhere down the recipe.
  const unitRows: string[] = []
  const walk = (r: ProductResult) => {
    for (const i of [...r.operations.flatMap((o) => o.inputs), ...r.unallocated]) {
      const bad = i.notCounted.filter(isUnitProblem)
      if (bad.length) unitRows.push(`${i.label}: ${bad.join('; ')}`)
      else if (i.made) walk(i.made)
    }
  }
  walk(res)
  if (unitRows.length) findings.push({ check: 'units', verdict: 'warns', short: `${plural(unitRows.length, 'unit')} not converting`, said: `${plural(unitRows.length, 'input')} not counted because a unit does not convert: ${unitRows.slice(0, 3).join('; ')}${unitRows.length > 3 ? '; ...' : ''}.`, rows: unitRows })
  const c = coverage(res, model), ready = carbonReady(res, model)
  findings.push(coverageFinding('cost', c), coverageFinding('carbon', c, ready))
  // G3-6: no routing, in plain words.
  if (!hasRouting(res)) {
    const steps = namedSteps(res)
    findings.push(steps
      ? { check: 'routing', verdict: 'warns', short: 'no time at its steps', said: `No time recorded at ${steps === 1 ? 'its one step' : `any of its ${steps} steps`}, so energy and labour are not counted for ${name}, only what goes into it.` }
      : { check: 'routing', verdict: 'warns', short: 'no steps recorded', said: `No steps recorded for ${name}, so energy and labour are not counted, only what goes into it.` })
  }
  if (recorded && recorded.cost > 0) {
    const model$ = D(res.cost), rec = D(recorded.cost)
    const off = model$.minus(rec).div(rec)
    if (off.abs().gt(MASS_TOLERANCE)) {
      findings.push({ check: 'tie', verdict: 'warns', short: `${off.abs().times(100).toDecimalPlaces(0).toFixed()}% off its own cost`, said: `The company's own cost is ${rec.toDecimalPlaces(4).toFixed()} per ${res.unit} (${recorded.ref}); the model counts ${model$.toDecimalPlaces(4).toFixed()}, ${off.abs().times(100).toDecimalPlaces(0).toFixed()}% ${off.isNeg() ? 'under' : 'over'}. The gap is not explained yet (see Ties).` })
    }
  }
  const primary = primaryShare(res)
  if (primary != null) findings.push({ check: 'primary_share', verdict: 'passes', short: `${primary}% primary`, said: `${primary}% of the counted carbon rests on primary figures (the company's own records, its suppliers' EPDs or footprints).` })
  const v = verdictOf({ kind: 'product', id, name }, findings)
  const shows = { cost: !withheld(v, 'cost'), carbon: !withheld(v, 'carbon') }
  const figure = (k: Kind) => {
    const mine = findings.filter((f) => ABOUT[f.check]?.includes(k))
    const verdict = worst(mine.map((f) => f.verdict))
    const fails = mine.filter((f) => f.verdict === 'fails'), warns = mine.filter((f) => f.verdict === 'warns')
    return { verdict, said: fails.length ? fails.map((f) => f.short).join('; ') : warns.length ? warns.map((f) => f.short).join('; ') : 'passes' }
  }
  const cost = coverOf('cost', c), carbon = coverStated(ready) ?? coverOf('carbon', asReady(c, ready))
  return {
    ...v, mass, coverage: c, ready, primaryShare: primary, shows, showNumber: shows.cost && shows.carbon, figures: { cost: figure('cost'), carbon: figure('carbon') },
    warnings: findings.filter((f) => f.verdict === 'warns').map((f) => f.said),
    covers: { cost: cost?.long ?? null, carbon: carbon?.long ?? null }, coversShort: { cost: cost?.short ?? null, carbon: carbon?.short ?? null },
  }
}

/** A workspace product's verdict on its saved answer (or the result given). `recorded`: recordedCosts(ws), when checking many. */
export function productCheck(ws: Workspace, p: Product, res = productAnswer(p).saved, recorded = recordedCosts(ws)): ProductVerdict {
  return productVerdict(res, latestModel(p), p.name, recordedFor(recorded, p), p.id)
}

// ── Items ────────────────────────────────────────────────────────────────────

/**
 * Each item the products use: whether they can count it. An item with no price or no factor where a product uses it,
 * or a unit that does not convert, warns, naming the products; one every product counts passes.
 */
export function itemVerdicts(ws: Workspace, asOf = today()): Map<string, ObjectVerdict> {
  const seen = new Map<string, { name: string; noPrice: Set<string>; noFactor: Set<string>; units: Set<string>; products: Set<string>; inWhole: Set<string> }>()
  for (const p of ws.products) {
    let res: ProductResult
    try { res = productAnswer(p, asOf).saved } catch { continue }
    const walk = (r: ProductResult, inPrice = false) => {
      const priced = inPrice || pricedWhole(r)
      for (const i of [...r.operations.flatMap((o) => o.inputs), ...r.unallocated]) {
        if (i.made && i.madeQuantity != null && !i.notCounted.length) { walk(i.made, priced); continue }
        const e = seen.get(i.itemId) ?? { name: i.label, noPrice: new Set<string>(), noFactor: new Set<string>(), units: new Set<string>(), products: new Set<string>(), inWhole: new Set<string>() }
        e.products.add(p.name)
        if (i.inWhole) e.inWhole.add(i.inWhole)
        for (const why of i.notCounted) {
          if (isUnitProblem(why)) e.units.add(`${p.name}: ${why}`)
          else if (/^no price for /.test(why)) { if (!priced) e.noPrice.add(p.name) }
          else if (/^no factor for /.test(why)) e.noFactor.add(p.name)
        }
        seen.set(i.itemId, e)
      }
    }
    walk(res)
  }
  const out = new Map<string, ObjectVerdict>()
  for (const [id, e] of seen) {
    const f: Finding[] = []
    if (e.units.size) f.push({ check: 'units', verdict: 'warns', short: 'unit does not convert', said: `A unit does not convert: ${[...e.units].join('; ')}.`, rows: [...e.units] })
    f.push(e.noPrice.size
      ? { check: 'price', verdict: 'warns', short: 'no price', said: `No price, so not in the cost of ${names([...e.noPrice], 3)}.`, rows: [...e.noPrice] }
      : { check: 'price', verdict: 'passes', short: 'priced', said: 'Priced wherever it is used.' })
    f.push(e.noFactor.size
      ? { check: 'factor', verdict: 'warns', short: 'no factor', said: `No carbon factor, so not in the carbon of ${names([...e.noFactor], 3)}.`, rows: [...e.noFactor] }
      : e.inWhole.size ? { check: 'factor', verdict: 'passes', short: 'in the whole', said: `Its carbon is in the figure for the whole ${names([...e.inWhole], 3)}.` }
      : { check: 'factor', verdict: 'passes', short: 'factored', said: 'Has a carbon factor wherever it is used.' })
    out.set(id, verdictOf({ kind: 'item', id, name: e.name }, f))
  }
  return out
}

// ── The site and its year ────────────────────────────────────────────────────

/** A utility bill of the site, as the check needs it: its meter, its service period, its energy quantity and total. */
export interface SiteBill {
  id: number; number: string; meter: number; service: string; billDate: string; start: string | null; end: string | null; quantity: string | null; unit: string | null; total: string
  /** The meter's convention, read over all its bills (lib/activity/split.ts): end day excluded when they share it. */
  endExclusive?: boolean
  /** The meter's site, by name, only when several sites are read together (T4, C3). */
  site?: string
  /** The file the bill was read from; none when it was typed. */
  documentId?: number
}
export interface SiteFacts { name: string; region: string | null; year: number | null; bills: SiteBill[] }

const DAY = 86400000
const day = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)))
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dayWords = (t: number) => { const d = new Date(t); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}` }
const yearOf = (t: number) => new Date(t).getUTCFullYear()
const rangeWords = (a: number, b: number) => (a === b ? dayWords(a) : new Date(a).getUTCMonth() === new Date(b).getUTCMonth() && yearOf(a) === yearOf(b) ? `${new Date(a).getUTCDate()} to ${dayWords(b)}` : `${dayWords(a)} to ${dayWords(b)}`)
const SERVICE_WORDS: Record<string, string> = { electricity: 'electricity', naturalGas: 'natural gas', propane: 'propane', fuelOil2: 'fuel oil', fuelOil: 'fuel oil', lpg: 'LPG', water: 'water', sewerage: 'sewerage', refuse: 'refuse', steam: 'steam', heat: 'heat', air: 'compressed air', other: 'other' }

/**
 * How a meter's bills state their periods. Many share the boundary day (23 Jan to 22 Feb, then 22 Feb to 23 Mar: the
 * end day is the next bill's first), so a bill's days are end minus start. Others state the last day itself (1 to 31
 * Jan, then 1 to 28 Feb). A meter is read as sharing only when two of its bills are seen to share a day; otherwise its
 * end days count as covered, so a lone bill never shows a one-day gap that is only a convention.
 */
function meterShares(dated: SiteBill[]): boolean {
  const told = dated.find((b) => b.endExclusive != null)
  return told ? told.endExclusive! : sharesBoundary(dated)
}

/** A period in words: "2024" for a calendar year, else its dates. */
export const periodLabel = (from: string, to: string) => (from.endsWith('-01-01') && to === `${from.slice(0, 4)}-12-31` ? from.slice(0, 4) : `${from} to ${to}`)

export interface PeriodDays {
  site?: string
  meter: number; service: string; covered: number; of: number; gaps: string[]; bills: number; undated: number
  /** Each gap as dates, and the two bills it falls between (null at the period's start or end). */
  gapRanges: Array<{ from: string; to: string; after: SiteBill | null; before: SiteBill | null }>
}

/**
 * The findings on a period's bills (CHK-1): for each meter, the days of the period its bills' service periods cover
 * (the gaps named), pairs of bills whose periods overlap, and the same bill twice. `from` and `to` are the period's
 * first and last days; `label` names it ("2024").
 */
export function periodFindings(bills: SiteBill[], from: string, to: string, label: string): { findings: Finding[]; days: PeriodDays[] } {
  const findings: Finding[] = []
  const days: PeriodDays[] = []
  const y0 = day(from), y1 = day(to) + DAY, of = Math.round((y1 - y0) / DAY)
  if (!bills.length) findings.push({ check: 'days', verdict: 'warns', short: `no bills for ${label}`, said: `No utility bills cover ${label} yet.` })
  for (const m of [...new Set(bills.map((b) => b.meter))]) {
    const mine = bills.filter((b) => b.meter === m)
    const service = SERVICE_WORDS[mine[0].service] ?? mine[0].service
    // T4, C3: with several sites read together, a finding names the site its meter is at.
    const site = mine[0].site ?? null, at = site ? ` at ${site}` : '', The = site ? `${site}: the` : 'The'
    const dated = mine.filter((b) => b.start && b.end).sort((a, b) => day(a.start!) - day(b.start!) || day(a.end!) - day(b.end!) || a.id - b.id)
    const shares = meterShares(dated)
    const endOf = (b: SiteBill) => day(b.end!) + (shares ? 0 : DAY)
    const words = (b: SiteBill) => `bill ${b.number} (${b.start} to ${b.end})`
    const covered = new Uint8Array(of)
    for (const b of dated) for (let t = Math.max(day(b.start!), y0); t < Math.min(endOf(b), y1); t += DAY) covered[Math.round((t - y0) / DAY)] = 1
    const n = covered.reduce((a, x) => a + x, 0)
    const gaps: string[] = []
    const gapRanges: PeriodDays['gapRanges'] = []
    const isoOf = (t: number) => new Date(t).toISOString().slice(0, 10)
    for (let i = 0; i < of; i++) {
      if (covered[i]) continue
      let j = i
      while (j + 1 < of && !covered[j + 1]) j++
      const a = y0 + i * DAY, b = y0 + j * DAY
      gaps.push(rangeWords(a, b))
      gapRanges.push({ from: isoOf(a), to: isoOf(b), after: [...dated].reverse().find((x) => endOf(x) <= a) ?? null, before: dated.find((x) => day(x.start!) > b) ?? null })
      i = j
    }
    const undated = mine.length - dated.length
    days.push({ meter: m, service, ...(site ? { site } : {}), covered: n, of, gaps, bills: mine.length, undated, gapRanges })
    if (n === of && !undated) findings.push({ check: 'days', verdict: 'passes', short: `${service} bills${at} cover ${label}`, said: `${The} ${service} bills cover every day of ${label}.` })
    else findings.push({
      check: 'days', verdict: 'warns', short: `${service} bills${at} cover ${n} of ${of} days`, rows: gaps,
      said: `${The} ${service} bills' service periods cover ${n} of ${of} days of ${label}${gaps.length ? `: none for ${gaps.slice(0, 3).join(', ')}${gaps.length > 3 ? ` and ${gaps.length - 3} more gaps` : ''}` : ''}${undated ? `; ${plural(undated, 'bill')} with no service period cannot be placed` : ''}.`,
    })
    // The same bill twice: one meter, the same service period, the same energy quantity and the same total.
    const twice: string[] = []
    const same = new Set<number>()
    for (let i = 0; i < dated.length; i++) for (let j = i + 1; j < dated.length; j++) {
      const a = dated[i], b = dated[j]
      if (a.start === b.start && a.end === b.end && (a.quantity == null ? b.quantity == null : b.quantity != null && D(a.quantity).eq(b.quantity)) && D(a.total).eq(b.total)) { twice.push(`${words(a)} and ${words(b)}`); same.add(b.id) }
    }
    // G3-4: a check that passes is listed too, so a person sees what was checked.
    if (!twice.length && dated.length) findings.push({ check: 'duplicate', verdict: 'passes', short: `no ${service} bill twice`, said: `No ${service} bill is in the books twice: ${plural(dated.length, `distinct bill`)}.` })
    if (twice.length) findings.push({ check: 'duplicate', verdict: 'fails', short: `the same ${service} bill twice`, rows: twice, withholds: ['energy', 'spend', 'scope1', 'scope2'], said: `The same ${service} bill is in the books twice: ${twice.slice(0, 2).join('; ')}${twice.length > 2 ? `; and ${twice.length - 2} more` : ''}. The site's energy, spend and carbon are not shown until one of each pair is voided.` })
    // Periods that overlap on one meter count those days twice.
    // R5: every pair a bill reaches, at the days both cover. Before, only neighbours by start were compared, at the first
    // one's end: a year's bill over twelve monthly ones named two pairs, the second 334 days for a 28-day February.
    const over: string[] = []
    const kept = dated.filter((b) => !same.has(b.id))
    for (let i = 0; i < kept.length; i++) for (let j = i + 1; j < kept.length && day(kept[j].start!) < endOf(kept[i]); j++) {
      const a = kept[i], b = kept[j]
      const d = Math.round((Math.min(endOf(a), endOf(b)) - day(b.start!)) / DAY)
      if (d > 0) over.push(`${words(a)} and ${words(b)}, ${plural(d, 'day')}`)
    }
    if (!over.length && kept.length > 1) findings.push({
      check: 'overlap', verdict: 'passes', short: `no ${service} overlaps`,
      said: `No two ${service} bills overlap${shares && !gapRanges.some((g) => g.after && g.before) ? ': each starts the day the last one ends' : ''}, so no day is counted twice.`,
    })
    if (over.length) findings.push({ check: 'overlap', verdict: 'warns', short: plural(over.length, `${service} overlap`), rows: over, said: `${plural(over.length, 'pair')} of ${service} bills overlap, so those days are counted twice: ${over.slice(0, 2).join('; ')}${over.length > 2 ? `; and ${over.length - 2} more` : ''}.` })
  }
  return { findings, days }
}

export interface SiteVerdict extends ObjectVerdict {
  /** The year's own verdict: its days covered, overlaps and duplicates (the site's verdict without the region). */
  year: ObjectVerdict | null
  /** Days of the year each meter's bills cover, by service period. */
  days: PeriodDays[]
}

export function siteVerdict(f: SiteFacts): SiteVerdict {
  const findings: Finding[] = []
  const g = gridVerdict(f.region)
  if (g.status === 'none') findings.push({ check: 'region', verdict: 'fails', short: 'no grid region', said: g.warning!, withholds: ['scope2'] })
  else if (g.warning) findings.push({ check: 'region', verdict: 'warns', short: g.status === 'national' ? 'US average grid' : 'not an eGRID subregion', said: g.warning })
  else findings.push({ check: 'region', verdict: 'passes', short: 'grid region set', said: `Grid region: ${regionWords(g.region)}.` })
  const p = f.year != null ? periodFindings(f.bills, `${f.year}-01-01`, `${f.year}-12-31`, String(f.year)) : { findings: [], days: [] }
  const year = f.year != null ? verdictOf({ kind: 'year', id: String(f.year), name: String(f.year) }, p.findings) : null
  return { ...verdictOf({ kind: 'site', id: 'site', name: f.name }, [...findings, ...p.findings]), year, days: p.days }
}

/** The site's facts from the workspace: its name and region (UI-8), the year every screen shows (PER-1), its bills. */
export function siteFacts(ws: Workspace): SiteFacts {
  return { name: ws.facility?.name ?? 'Site', region: ws.facility?.region ?? ws.site.region ?? null, year: ws.site.year ?? ws.period?.year ?? null, bills: ws.site.periodBills ?? [] }
}
export const siteCheck = (ws: Workspace) => siteVerdict(siteFacts(ws))
