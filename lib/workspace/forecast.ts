/**
 * Forecast (stage G, M5 of the finish plan): "What will the coming years cost and emit?" A projection, not a model
 * trained on demo data: the record's quantities after the changes done, at the planned volume, priced by the price
 * outlook and with the grid factor; a second line with the chosen plan items from the next year. The range comes from
 * the outlook's cases (PRICE_OUTLOOK), never from month-to-month swing. The backtest needs 24 monthly records.
 */
import Decimal from 'decimal.js'
import { SITE_FACTORS } from './library'
import { planOptions } from './plan'
import type { Workspace } from './types'

const D = (x: Decimal.Value) => new Decimal(x)

/**
 * Industrial price outlook, as an index on the record's year, by year and case (EIA Annual Energy Outlook, Table 3,
 * industrial electricity and natural gas). Empty until the tables are loaded: the forecast is then flat at the
 * record's prices and says so.
 */
export const PRICE_OUTLOOK: { source: string; base: number; electricity: Record<'reference' | 'low' | 'high', Record<number, number>>; gas: Record<'reference' | 'low' | 'high', Record<number, number>> } | null = null

export function forecastAnswer(ws: Workspace, opts: { years?: number; chosen?: string[] } = {}) {
  const rec = ws.site.itac
  if (!rec) return null
  const years = opts.years ?? ws.forecast.years
  const fy = Number(rec.plant.fiscalYear.value)
  const s = (code: string) => rec.streams.find((x) => x.code === code)
  const options = planOptions(ws)
  const done = options.filter((o) => o.status === 'done' || o.status === 'verified')
  const chosen = options.filter((o) => (opts.chosen ?? []).includes(o.id) && !done.includes(o))
  const minus = (os: typeof options, k: 'kwh' | 'kwMonths' | 'mmbtu') => os.reduce((a, o) => a.plus(o.saved[k]), D(0))
  const savesOf = (os: typeof options) => os.reduce((a, o) => a.plus(o.savesPerYear), D(0))
  const recordCost = rec.streams.reduce((a, x) => a.plus(D(x.costCents ?? 0).div(100)), D(0))
  const after = {
    kwh: D(s('EC')?.usage ?? 0).minus(minus(done, 'kwh')),
    kwMonths: D(s('ED')?.usage ?? 0).minus(minus(done, 'kwMonths')),
    mmbtu: D(s('E2')?.usage ?? 0).minus(minus(done, 'mmbtu')),
    cost: recordCost.minus(savesOf(done)),
  }
  const carbonT = (kwh: Decimal, mmbtu: Decimal) => kwh.times(SITE_FACTORS.gridLocation.value).plus(mmbtu.times(SITE_FACTORS.naturalGas.value)).div(1000)
  const index = (kind: 'electricity' | 'gas', y: number, c: 'reference' | 'low' | 'high') => {
    if (!PRICE_OUTLOOK) return D(1)
    const t = PRICE_OUTLOOK[kind][c]
    return D(t[y] ?? t[Math.max(...Object.keys(t).map(Number).filter((k) => k <= y))] ?? 1).div(t[PRICE_OUTLOOK.base] ?? 1)
  }
  const elecShare = (() => {
    const e = ['EC', 'ED', 'EF'].reduce((a, c) => a.plus(D(s(c)?.costCents ?? 0).div(100)), D(0))
    return recordCost.gt(0) ? e.div(recordCost) : D(1)
  })()
  const priced = (cost: Decimal, y: number, c: 'reference' | 'low' | 'high') => cost.times(elecShare).times(index('electricity', y, c)).plus(cost.times(D(1).minus(elecShare)).times(index('gas', y, c)))
  const rows = Array.from({ length: years }, (_, i) => {
    const y = fy + 1 + i
    const withPlan = i === 0 || !chosen.length ? null : {
      kwh: after.kwh.minus(minus(chosen, 'kwh')), mmbtu: after.mmbtu.minus(minus(chosen, 'mmbtu')), cost: after.cost.minus(savesOf(chosen)),
    }
    return {
      year: y,
      kwh: after.kwh.toFixed(), kwMonths: after.kwMonths.toFixed(), mmbtu: after.mmbtu.toFixed(),
      cost: { reference: priced(after.cost, y, 'reference').toFixed(0), low: priced(after.cost, y, 'low').toFixed(0), high: priced(after.cost, y, 'high').toFixed(0) },
      carbonT: carbonT(after.kwh, after.mmbtu).toFixed(2),
      withPlan: withPlan ? { cost: priced(withPlan.cost, y, 'reference').toFixed(0), carbonT: carbonT(withPlan.kwh, withPlan.mmbtu).toFixed(2) } : null,
    }
  })
  const committed = options.filter((o) => o.status === 'approved' || o.status === 'in progress').reduce((a, o) => a.plus(o.cost), D(0))
  return {
    question: 'What will the coming years cost and emit?',
    basis: `FY${fy} record less the ${done.length} changes done (${done.map((o) => `#${o.number}`).join(', ')}); ${rec.plant.productionLevel.value} units a year (the record's volume)`,
    prices: PRICE_OUTLOOK ? `${PRICE_OUTLOOK.source}; the range is its low and high cases` : `flat at the FY${fy} record's prices: the price outlook is not loaded, so there is no range yet`,
    grid: `${SITE_FACTORS.gridLocation.value} kg/kWh every year (${SITE_FACTORS.gridLocation.source.label}); year-by-year grid factors come later`,
    rows,
    chosen: chosen.map((o) => o.id),
    committed: committed.toFixed(2),
    backtest: 'needs 24 monthly records: the ITAC record is one year',
  }
}
