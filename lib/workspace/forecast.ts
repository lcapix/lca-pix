/**
 * Forecast (stage G, M5 of the finish plan; V2's method since plan 08's P2, Shreya 2026-11-18): "What will the coming
 * years cost and emit?" A projection, not a model trained on demo data. The year's drivers after the changes done
 * (each saved kWh, kW-month and MMBtu off its driver) priced at the plant's own paid rates, as V2's forecast prices
 * them, so year 1 is V2's next twelve months; then each carrier moved year by year by its own price outlook; carbon at
 * the site's factors; a second line with the chosen plan items from the next year, by the same rule. The range comes
 * from the outlook's cases (PRICE_OUTLOOK), never from month-to-month swing. The backtest needs 24 monthly records.
 */
import Decimal from 'decimal.js'
import outlook from './aeo2026-industrial.json'
import { siteFactors } from './site'
import { planOptions } from './plan'
import type { Workspace } from './types'

const D = (x: Decimal.Value) => new Decimal(x)

type Case = 'reference' | 'low' | 'high'
type Series = Record<string, number>
/**
 * Industrial price outlook (EIA AEO2026, Table 3; aeo2026-industrial.json keeps the source, the files and the rows):
 * real 2025 dollars per MMBtu by year for the reference case and the two oil-and-gas-supply cases (high supply gives
 * the low prices, low supply the high ones). The record's own prices are taken as the outlook's first year in every
 * case, and each year moves by the case's price over the reference's first-year price: a range in 2025 dollars.
 */
export const PRICE_OUTLOOK = outlook as { source: string; files: Record<Case, string>; base: number } & Record<Case, { electricity: Series; gas: Series }>

export function forecastAnswer(ws: Workspace, opts: { years?: number; chosen?: string[] } = {}) {
  const rec = ws.site.record
  if (!rec) return null
  const f = siteFactors(ws)
  const years = opts.years ?? ws.forecast.years
  const fy = Number(rec.plant.fiscalYear.value)
  const s = (code: string) => rec.streams.find((x) => x.code === code)
  const options = planOptions(ws)
  const done = options.filter((o) => o.status === 'completed')
  const chosen = options.filter((o) => (opts.chosen ?? []).includes(o.id) && !done.includes(o))
  const minus = (os: typeof options, k: 'kwh' | 'kwMonths' | 'mmbtu') => os.reduce((a, o) => a.plus(o.saved[k]), D(0))
  const cost = (code: string) => D(s(code)?.costCents ?? 0).div(100)
  // The plant's paid rate for a driver over the year (amount over quantity): V2's forward rate when no rate card is in force.
  const rate = (code: string) => { const x = s(code); return x?.usage ? cost(code).div(x.usage) : D(0) }
  const elecRecord = ['EC', 'ED', 'EF'].reduce((a, c) => a.plus(cost(c)), D(0))
  const otherRecord = rec.streams.reduce((a, x) => a.plus(D(x.costCents ?? 0).div(100)), D(0)).minus(elecRecord)
  /** The carriers' costs after a set of changes: each saved quantity off its driver, at the paid rate. */
  const lowered = (os: typeof options, base = { elec: elecRecord, other: otherRecord }) => ({
    elec: base.elec.minus(minus(os, 'kwh').times(rate('EC'))).minus(minus(os, 'kwMonths').times(rate('ED'))),
    other: base.other.minus(minus(os, 'mmbtu').times(rate('E2'))),
  })
  const afterCost = lowered(done)
  const after = {
    kwh: D(s('EC')?.usage ?? 0).minus(minus(done, 'kwh')),
    kwMonths: D(s('ED')?.usage ?? 0).minus(minus(done, 'kwMonths')),
    mmbtu: D(s('E2')?.usage ?? 0).minus(minus(done, 'mmbtu')),
  }
  // A carrier V2 could not count adds no carbon here, and the forecast says so (f.grid.label); never a zero factor.
  const carbonT = (kwh: Decimal, mmbtu: Decimal) => kwh.times(f.grid.value ?? 0).plus(mmbtu.times(f.gas.value ?? 0)).div(1000)
  const index = (kind: 'electricity' | 'gas', y: number, c: Case) => {
    const t = PRICE_OUTLOOK[c][kind]
    const last = Math.max(...Object.keys(t).map(Number))
    const at = t[String(Math.min(Math.max(y, PRICE_OUTLOOK.base), last))]
    return D(at).div(PRICE_OUTLOOK.reference[kind][String(PRICE_OUTLOOK.base)])
  }
  const priced = (parts: { elec: Decimal; other: Decimal }, y: number, c: Case) => parts.elec.times(index('electricity', y, c)).plus(parts.other.times(index('gas', y, c)))
  const rows = Array.from({ length: years }, (_, i) => {
    const y = fy + 1 + i
    const withPlan = i === 0 || !chosen.length ? null : {
      kwh: after.kwh.minus(minus(chosen, 'kwh')), mmbtu: after.mmbtu.minus(minus(chosen, 'mmbtu')), cost: lowered(chosen, afterCost),
    }
    return {
      year: y,
      kwh: after.kwh.toFixed(), kwMonths: after.kwMonths.toFixed(), mmbtu: after.mmbtu.toFixed(),
      cost: { reference: priced(afterCost, y, 'reference').toFixed(0), low: priced(afterCost, y, 'low').toFixed(0), high: priced(afterCost, y, 'high').toFixed(0) },
      carbonT: carbonT(after.kwh, after.mmbtu).toFixed(2),
      withPlan: withPlan ? { cost: priced(withPlan.cost, y, 'reference').toFixed(0), carbonT: carbonT(withPlan.kwh, withPlan.mmbtu).toFixed(2) } : null,
    }
  })
  const committed = options.filter((o) => o.status === 'approved' || o.status === 'in_progress').reduce((a, o) => a.plus(o.cost), D(0))
  return {
    question: 'What will the coming years cost and emit?',
    // V2's projection of the next twelve months from the books (by month and account; committed orders, depreciation
    // and obligations included), with the changes done as a scenario; the years below carry the outlook's range.
    nextTwelveMonths: ws.forecast.months ?? null,
    basis: `${fy}'s drivers less the ${done.length} changes done (${done.map((o) => (o.number != null ? `#${o.number}` : o.name)).join(', ')}): each saved kWh, kW-month and MMBtu off its driver at the plant's paid rate, as the books' forecast prices it (year 1 is the books' next twelve months); ${rec.plant.productionLevel.value ?? 'the records\''} volume`,
    prices: `${fy}'s paid rates taken as ${PRICE_OUTLOOK.base}'s, then each carrier (electricity, and gas with the rest) moved year by year by ${PRICE_OUTLOOK.source}. The range: low is the High Oil and Gas Supply case, high the Low Oil and Gas Supply case. In 2025 dollars; quantities stay at the year's`,
    outlook: { base: PRICE_OUTLOOK.base, files: PRICE_OUTLOOK.files },
    grid: f.grid.value ? `${f.grid.value.toDecimalPlaces(6).toFixed()} kg/kWh every year (${f.grid.label}); year-by-year grid factors come later` : `electricity's carbon ${f.grid.label}`,
    rows,
    chosen: chosen.map((o) => o.id),
    committed: committed.toFixed(2),
    backtest: ws.site.itac ? 'needs 24 monthly records: the ITAC record is one year' : `needs 24 monthly records: the records hold ${ws.site.records?.billMonths.length ?? 0} month(s) of bills`,
  }
}
