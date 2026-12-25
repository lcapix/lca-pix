/**
 * Stage 5: one change mechanism. A cut is a list of things it saves a year (a resource, a quantity in its unit, the $ its
 * source states), each saved quantity counted at the factor the emission run itself would pick for it (the site's grid
 * region, the fuel, the unit, the day: lib/carbon/emissions.ts pick). The same cut, run through these functions, lowers
 * the site's year, the forecast and a product's share by the same kg. Nothing here reads the database: the loader
 * (lib/forecast/base.ts) gives the factors and the bills, already picked and split.
 *
 * Figures stay exact (Decimal, unrounded) until a screen shows them; totals are summed before rounding, and what a cut
 * takes off is exact too (cutIn), so every "after" is its exact "before" less the exact cut, rounded once as shown
 * (answer set itac-tt0355-gt1003.md, decided 2026-12-03). A fall worked from two shown figures can then be a gram off
 * the cut shown. cutYear is the cut's own figures as shown.
 */
import Decimal from 'decimal.js'

// The books' own arithmetic (lib/exact-money.ts): forty digits, half up, never scientific notation.
const X = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP, toExpNeg: -30, toExpPos: 30 })
export type Exact = InstanceType<typeof X>
export const D = (x: Decimal.Value): Exact => new X(x)

/**
 * What an ITAC resource code is (the ITAC workbook's Terms sheet, ASSESS's plant usage terms): its words and unit, and
 * the emission run's activity when the factor library counts it. R1 and R6, which the Terms sheet does not define, are
 * ITAC's own words from DOE's IAC database pages (decoded by discovery 2026-12-03, answer set itac-tt0355-gt1003.md):
 * dollars only, no carbon; R6 is a one-time amount, never "a year". Any other code is shown as its code, never guessed.
 */
export const RESOURCES: Readonly<Record<string, { words: string; unit: string; activity: string | null; once?: true }>> = {
  EC: { words: 'electricity used', unit: 'kWh', activity: 'electricity' },
  ED: { words: 'electricity demand', unit: 'kW-month', activity: null },
  EF: { words: 'electricity fees', unit: '$', activity: null },
  E2: { words: 'natural gas', unit: 'MMBtu', activity: 'naturalGas' },
  E3: { words: 'LPG', unit: 'MMBtu', activity: 'lpg' },
  E4: { words: '#1 fuel oil', unit: 'MMBtu', activity: null },
  E5: { words: '#2 fuel oil', unit: 'MMBtu', activity: 'fuelOil2' },
  E6: { words: '#4 fuel oil', unit: 'MMBtu', activity: null },
  E7: { words: '#6 fuel oil', unit: 'MMBtu', activity: null },
  E8: { words: 'coal', unit: 'MMBtu', activity: null },
  E9: { words: 'wood', unit: 'MMBtu', activity: null },
  E10: { words: 'paper', unit: 'MMBtu', activity: null },
  E11: { words: 'other gas', unit: 'MMBtu', activity: null },
  E12: { words: 'other energy', unit: 'MMBtu', activity: null },
  R1: { words: 'personnel changes', unit: '$', activity: null },
  // V2 sprint, R9a: a product scenario put in the plan: its dollars a year on materials, parts and energy together.
  M1: { words: 'cost of making a product', unit: '$', activity: null },
  // V2 sprint, T7: a chemical used again. Its kg CO2e is scope 3 and is kept with the suggestion it came from (cutKg).
  M2: { words: 'chemical not bought again', unit: 'kg', activity: null },
  M3: { words: 'waste not sent away', unit: 'kg', activity: null },
  // V2 sprint, T7: an energy audit that gives one $ for a measure and not which bill it is on. No carbon is worked from it.
  U1: { words: 'utility bills, not split', unit: '$', activity: null },
  R6: { words: 'one-time revenue or avoided cost', unit: '$', activity: null, once: true },
}
/** A one-time amount (R6): not a saving a year, so it is kept out of every yearly figure and shown as once. */
export const isOnce = (code: string) => RESOURCES[code]?.once === true
/** T7: what using a chemical again saves. Its carbon is not the site's own, so no factor here counts it. */
export const isReuse = (code: string) => code === 'M2' || code === 'M3'
/** A saving on the energy bills (ITAC's E codes): the only dollars the forecast, which is made from the bills, moves by. */
export const onBills = (code: string) => /^E/.test(code)
/** The resource a person names in plain words on a typed cut, to its code. */
export const TYPED: Readonly<Record<string, string>> = { electricity: 'EC', demand: 'ED', naturalGas: 'E2', lpg: 'E3', fuelOil2: 'E5' }
export const resourceWords = (code: string) => RESOURCES[code]?.words ?? `ITAC code ${code} (not defined in the file)`

/** A factor as the loader picked it: kg CO2e per unit (exact), and where it is from; or why there is none. */
export type FactorUse = { kgPerUnit: string; unit: string; source: string } | { reason: string }

/** One thing a cut saves a year. */
export interface ChangeLine {
  code: string
  words: string
  /** Units saved a year (null when the source gives only dollars); below zero when the cut uses more. */
  quantity: string | null
  unit: string | null
  /** $ a year, as the source states it (or priced at the site's own rate, with the method saying so); once for R6. */
  saved: string
  method: string
}

export interface Cut {
  initiativeId: number
  /** The first day it saves (planned savings' period_from); null: not given. */
  inService: string | null
  status: string
  lines: ChangeLine[]
}

export interface LineCarbon { kg: string | null; trace: string; reason?: string }

/** A line's kg CO2e a year at a factor: units saved x kg a unit, exact. Null with the reason when it has none. */
export function lineCarbon(l: ChangeLine, factors: Record<string, FactorUse>): LineCarbon {
  const r = RESOURCES[l.code]
  if (l.quantity == null || !r) return { kg: null, trace: `${resourceWords(l.code)}: dollars only, no carbon`, reason: 'dollars only' }
  if (!r.activity) return { kg: null, trace: `${r.words}: no factor for it in the factor library`, reason: `no factor for ${r.words}` }
  const f = factors[r.activity]
  if (!f) return { kg: null, trace: `${r.words}: no factor loaded`, reason: `no factor for ${r.words}` }
  if ('reason' in f) return { kg: null, trace: `${r.words}: ${f.reason}`, reason: f.reason }
  const kg = D(l.quantity).times(f.kgPerUnit)
  // On screen: the quantity grouped with commas, the factor rounded to 6 places (the cell carries the exact product).
  const qty = D(l.quantity).toNumber().toLocaleString('en-US', { maximumFractionDigits: 10 })
  return { kg: kg.toString(), trace: `${qty} ${l.unit} x ${D(f.kgPerUnit).toDecimalPlaces(6).toString()} kg a ${f.unit} (${f.source})` }
}

/** A cut's kg a year at these factors: the sum of its lines' (exact); and the lines with none, said. */
export function cutKg(c: Pick<Cut, 'lines'>, factors: Record<string, FactorUse>): { kg: Exact; byScope: { 1: Exact; 2: Exact }; uncounted: string[] } {
  let kg = D(0)
  const byScope = { 1: D(0), 2: D(0) }
  const uncounted: string[] = []
  for (const l of c.lines) {
    const x = lineCarbon(l, factors)
    if (x.kg == null) { if (l.quantity != null) uncounted.push(x.trace); continue }
    kg = kg.plus(x.kg)
    byScope[RESOURCES[l.code].activity === 'electricity' ? 2 : 1] = byScope[RESOURCES[l.code].activity === 'electricity' ? 2 : 1].plus(x.kg)
  }
  return { kg, byScope, uncounted }
}

// ── days ───────────────────────────────────────────────────────────────────

const DAY = 86400000
const utc = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)))
export const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate()
export const daysInYear = (year: number) => (new Date(Date.UTC(year, 1, 29)).getUTCMonth() === 1 ? 366 : 365)

/** The days of a month (1 to 12) of a year on or after a cut's first day: all of them when it has none. */
export function daysInService(inService: string | null, year: number, month: number): number {
  const n = daysInMonth(year, month)
  if (!inService) return n
  const first = utc(`${year}-${String(month).padStart(2, '0')}-01`)
  const start = utc(inService)
  if (start <= first) return n
  return Math.max(0, n - Math.round((start - first) / DAY))
}
export const yearInService = (inService: string | null, year: number) => Array.from({ length: 12 }, (_, i) => daysInService(inService, year, i + 1)).reduce((a, b) => a + b, 0)

/** A cut's share of a month of a year: its days in service there over the year's days (a year's saving spread by day). */
export const monthShare = (c: Pick<Cut, 'inService'>, year: number, month: number) => D(daysInService(c.inService, year, month)).div(daysInYear(year))
export const yearShare = (c: Pick<Cut, 'inService'>, year: number) => D(yearInService(c.inService, year)).div(daysInYear(year))

/** A cut's units, $ and kg in a share of a year: exact. kWh and MMBtu are kept apart for the forecast's columns. */
export function cutIn(c: Cut, share: Exact, factors: Record<string, FactorUse>) {
  const qty = (unit: string) => c.lines.filter((l) => l.quantity != null && l.unit === unit).reduce((a, l) => a.plus(l.quantity!), D(0)).times(share)
  return {
    kwh: qty('kWh'), mmbtu: qty('MMBtu'),
    // The forecast is the energy bills: only what a cut saves on them (personnel and one-time amounts stay on Plan).
    saved: c.lines.filter((l) => onBills(l.code)).reduce((a, l) => a.plus(l.saved), D(0)).times(share),
    savedElectricity: c.lines.filter((l) => ['EC', 'ED', 'EF'].includes(l.code)).reduce((a, l) => a.plus(l.saved), D(0)).times(share),
    kg: cutKg(c, factors).kg.times(share),
  }
}

type CutSums = ReturnType<typeof cutIn>
/** The places each of a cut's figures is shown to: kWh and $ to the cent, MMBtu and kg to the thousandth. */
const PLACES: Readonly<Record<keyof CutSums, number>> = { kwh: 2, mmbtu: 3, saved: 2, savedElectricity: 2, kg: 3 }

/**
 * A cut's figures for a year, each rounded once to the place it is shown to: what it takes off the site's year, the
 * forecast's year and the product is this one figure, so before less the cut is after, to the gram, everywhere.
 */
export function cutYear(c: Cut, year: number, factors: Record<string, FactorUse>): CutSums {
  const x = cutIn(c, yearShare(c, year), factors)
  return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, v.toDecimalPlaces(PLACES[k as keyof CutSums], X.ROUND_HALF_UP)])) as CutSums
}

/** Parts of a rounded whole by weights that add up to it exactly (largest remainder, first part first on a tie). */
export function apportionExact(whole: Exact, weights: Exact[], places: number): Exact[] {
  const total = weights.reduce((a, w) => a.plus(w), D(0))
  if (total.lte(0)) return weights.map(() => D(0))
  const unit = D(10).pow(-places)
  const sign = whole.isNegative() ? -1 : 1
  const abs = whole.abs()
  const exact = weights.map((w) => abs.times(w).div(total))
  const parts = exact.map((x) => x.toDecimalPlaces(places, X.ROUND_DOWN))
  let left = abs.minus(parts.reduce((a, p) => a.plus(p), D(0))).div(unit).round().toNumber()
  const order = exact.map((x, i) => ({ i, frac: x.minus(parts[i]) })).sort((a, b) => b.frac.cmp(a.frac) || a.i - b.i)
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) parts[order[k].i] = parts[order[k].i].plus(unit)
  return parts.map((p) => p.times(sign))
}

/** A cut's year (cutYear) shared to its months by its days in service in each: the twelve add up to the year exactly. */
export function cutMonths(c: Cut, year: number, factors: Record<string, FactorUse>): CutSums[] {
  const y = cutYear(c, year, factors)
  const days = Array.from({ length: 12 }, (_, i) => D(daysInService(c.inService, year, i + 1)))
  const by = Object.fromEntries((Object.keys(PLACES) as Array<keyof CutSums>).map((k) => [k, apportionExact(y[k], days, PLACES[k])])) as Record<keyof CutSums, Exact[]>
  return days.map((_, i) => Object.fromEntries((Object.keys(PLACES) as Array<keyof CutSums>).map((k) => [k, by[k][i]])) as CutSums)
}
