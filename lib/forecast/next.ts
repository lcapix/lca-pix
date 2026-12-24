/**
 * S2: the twelve months after the last bill, each meter's same month a year before carried forward (lib/forecast/range.ts),
 * with the range when it has been earned: two years of bills, every month's own last year on the bills, and a service the
 * range was tested on. Several meters' ranges are added end to end, as if they all missed the same way: wider than the
 * truth, never narrower. Exact throughout; the screen rounds once. The same bills give the same bytes.
 */
import { D, daysInMonth, type Exact } from './changes'
import type { ForecastBase, Stream } from './base'
import { lastYearOf, monthNo, moves, NOT_SHOWN, rangeFactor, RANGE_SERVICES, RANGE_SHOWN, ratesOf, spreadOf } from './range'

/** The rule's name on every kept forecast; a changed rule takes a new one. */
export const METHOD = 'last-year-1'
export const SERVICE_WORDS: Record<string, string> = { electricity: 'electricity', naturalGas: 'natural gas', lpg: 'LPG', propane: 'propane', fuelOil2: '#2 fuel oil', steam: 'steam', heat: 'heat', water: 'water', sewerage: 'sewerage', refuse: 'refuse' }
export const serviceWords = (s: string) => SERVICE_WORDS[s] ?? s

export interface NextMonth {
  meterId: number; service: string; unit: string | null
  /** Year x 12 + month - 1, of the month forecast and of the one carried forward. */
  t: number; from: number; fromDays: number; days: number
  quantity: string | null; quantityLow: string | null; quantityHigh: string | null
  amount: string; amountLow: string | null; amountHigh: string | null
  kg: string | null
}
export interface NextTwelve {
  first: number
  monthsBilled: number
  months: NextMonth[]
  missing: string[]
  amount: string; low: string | null; high: string | null; kg: string
  /** Why there is no range; null when there is one. */
  why: string | null
}

const kgOf = (s: Stream, qty: Exact) => ('reason' in s.factor ? null : qty.times(s.factor.kgPerUnit))

export function nextTwelve(base: ForecastBase, shown: boolean = RANGE_SHOWN): NextTwelve | { why: string } {
  if (!base.streams.length) return { why: 'There are no utility bills yet.' }
  const yearly = base.streams.find((s) => s.yearly)
  if (yearly) return { why: `One ${serviceWords(yearly.service)} bill covers ${yearly.yearly!.days} days, so the bills give a year and no months.` }
  const read = base.streams.map((s) => ({ s, quantity: ratesOf(s, 'quantity'), amount: ratesOf(s, 'amount') }))
  const last = Math.max(...read.flatMap((r) => [...r.amount.keys()]))
  if (!Number.isFinite(last)) return { why: 'No month has bills for at least half of its days yet.' }
  const first = last + 1
  const months: NextMonth[] = [], missing: string[] = [], whys = new Set<string>()
  let amount = D(0), low = D(0), high = D(0), kg = D(0)
  for (const { s, ...rates } of read) {
    const spread = { quantity: spreadOf(rates.quantity, moves(rates.quantity), first), amount: spreadOf(rates.amount, moves(rates.amount), first) }
    const counts = s.unit != null
    if ('why' in spread.amount) whys.add(spread.amount.why)
    if (!RANGE_SERVICES.includes(s.service)) whys.add(`The range has not been tested on ${serviceWords(s.service)} bills.`)
    let own = D(0)
    for (let t = first; t < first + 12; t++) {
      const y = Math.floor(t / 12), m = (t % 12) + 1, years = s.months[String(m).padStart(2, '0')]?.years ?? {}
      const from = lastYearOf(years, m, y)
      if (!from) { missing.push(`${serviceWords(s.service)}, ${y}-${String(m).padStart(2, '0')}`); whys.add(`No ${serviceWords(s.service)} bill covers one of the months a year before, so the twelve months are not whole.`); continue }
      const src = years[from], k = D(daysInMonth(y, m)).div(src.days), source = monthNo(Number(from), m)
      if (source !== t - 12) whys.add(`Some months have no bill from the year just before, and the range was tested only one year ahead.`)
      const q = counts ? D(src.quantity).times(k) : null, a = D(src.amount).times(k)
      const fq = q && !('why' in spread.quantity) && source === t - 12 && RANGE_SERVICES.includes(s.service) ? rangeFactor(spread.quantity, 'quantity', 'month') : null
      const fa = !('why' in spread.amount) && source === t - 12 && RANGE_SERVICES.includes(s.service) && a.gt(0) ? rangeFactor(spread.amount, 'amount', 'month') : null
      const c = q ? kgOf(s, q) : null
      own = own.plus(a); if (c) kg = kg.plus(c)
      months.push({
        meterId: s.meterId, service: s.service, unit: s.unit, t, from: source, fromDays: src.days, days: daysInMonth(y, m),
        quantity: q?.toFixed() ?? null, quantityLow: fq ? q!.div(fq).toFixed() : null, quantityHigh: fq ? q!.times(fq).toFixed() : null,
        amount: a.toFixed(), amountLow: fa ? a.div(fa).toFixed() : null, amountHigh: fa ? a.times(fa).toFixed() : null, kg: c?.toFixed() ?? null,
      })
    }
    amount = amount.plus(own)
    if (!('why' in spread.amount)) { const f = rangeFactor(spread.amount, 'amount', 'year'); low = low.plus(own.div(f)); high = high.plus(own.times(f)) }
  }
  if (!months.length) return { why: 'No month has a bill from a year before to carry forward.' }
  const why = [...whys][0] ?? (shown ? null : NOT_SHOWN)
  if (why) for (const m of months) m.quantityLow = m.quantityHigh = m.amountLow = m.amountHigh = null
  return {
    first, monthsBilled: Math.max(...read.map((r) => r.amount.size)), months, missing,
    amount: amount.toFixed(), low: why ? null : low.toFixed(), high: why ? null : high.toFixed(), kg: kg.toFixed(), why,
  }
}
