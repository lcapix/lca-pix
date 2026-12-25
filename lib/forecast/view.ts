/**
 * What the screens say of the forecast's range and the monthly check (T1): Forecast's first answer and "How past forecasts
 * did", Home's "This month's bill" and its late bill. Figures are rounded here, once; the working is in next.ts and check.ts.
 */
import type { Workspace } from '@/lib/workspace/types'
import { billCheck, lateBills, sharesDays, usual, type CheckInputs } from './check'
import { D, cutIn, monthShare, type Cut } from './changes'
import { nextTwelve, serviceWords } from './next'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const monthWords = (t: number) => `${MONTHS[t % 12]} ${Math.floor(t / 12)}`
export const dayWords = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`
const inputs = (ws: Workspace): CheckInputs => ws.forecast.kept ?? { runs: [], answers: [], units: {} }
const spanWords = (from: string, to: string) => `${dayWords(from)} to ${dayWords(to)}`

/** How the range was tested, in a sentence a person can weigh (the figures are docs/testing/v2-sprint/T1.md's). */
export const RANGE_TESTED = 'The range was learned on half of the electricity meters of the New York City Housing Authority, from their bills to 2017. On the other half, from 2020 to 2025, it held 92% of the yearly dollar totals and 95% of the monthly dollar bills. Those are apartment buildings, not plants.'
export const CHECK_TESTED = 'On real electricity bills it had not seen, this check asked about 8 in 100 ordinary three-month totals, and caught 80 in 100 jumps of 30%. Those were apartment buildings. On US utilities\' reports of one to three industrial customers it asked about 10 in 100, and caught 53 in 100 jumps of 30%. It misses many smaller ones.'

/** The twelve months after the last bill: the first answer on Forecast. Cuts done since the bills come off, as in the year. */
export function nextNow(ws: Workspace, done: Cut[]) {
  const base = ws.forecast.base
  if (!base) return null
  const n = nextTwelve(base)
  if (!('months' in n)) return { why: n.why }
  let saved = D(0), kg = D(0)
  for (const c of done) for (let t = n.first; t < n.first + 12; t++) { const x = cutIn(c, monthShare(c, Math.floor(t / 12), (t % 12) + 1), base.factors.now); saved = saved.plus(x.saved); kg = kg.plus(x.kg) }
  const usd = (x: string) => D(x).minus(saved).toFixed(2)
  const from = monthWords(n.first), to = monthWords(n.first + 11)
  return {
    from, to, cost: usd(n.amount), carbonT: D(n.kg).minus(kg).div(1000).toFixed(3),
    low: n.low == null ? null : usd(n.low), high: n.high == null ? null : usd(n.high),
    monthsBilled: n.monthsBilled, made: dayWords(base.asOf), missing: n.missing,
    why: null, noRange: n.why == null ? null : `Last year carried forward. ${n.why}`,
    tested: n.why == null ? RANGE_TESTED : null,
    working: `Each month is its daily average a year before, times its days. ${n.low == null ? '' : `The range comes from how far this site's own months have moved from the year before, joined with what real meters did. ${new Set(n.months.map((m) => m.meterId)).size > 1 ? 'The meters\' ranges are added, as if they all missed the same way, so it is on the wide side. ' : ''}`}`.trim(),
  }
}

/** Each of the last twelve bills a meter beside its forecast: one kept before it, or last year worked out again. */
export function pastForecasts(ws: Workspace) {
  const x = inputs(ws)
  return (ws.forecast.base?.streams ?? []).filter((s) => !s.yearly).flatMap((s) => (s.bills ?? []).slice(-12).flatMap((b) => {
    const c = billCheck(s, b, x)
    return c ? [{ what: serviceWords(s.service), from: b.start, to: b.end, span: spanWords(b.start, b.end), forecast: c.expected, actual: c.actual, gap: c.gap, basis: c.run ? `kept ${dayWords(c.run.madeAt.slice(0, 10))}` : 'worked out again' }] : []
  })).sort((a, b) => b.to.localeCompare(a.to) || a.what.localeCompare(b.what))
}

/** Home's "This month's bill": the latest bill of each meter, its gap in three parts, and whether to ask. */
export interface BillNow {
  bill: number; what: string; span: string; actual: string; expected: string | null; why?: string
  gap?: string; price?: string | null; units?: string | null; rest?: string; unit?: string | null; basis?: string; noUnits?: string | null; noPrice?: string | null
  ask?: 'above' | 'below' | null; said?: string; usual?: string | null; answer?: { answer: string; note: string | null; by: string | null; on: string } | null
}
export function billsNow(ws: Workspace): BillNow[] {
  const x = inputs(ws)
  return (ws.forecast.base?.streams ?? []).flatMap((s): BillNow[] => {
    const b = s.bills?.[s.bills.length - 1]
    if (!b) return []
    const what = serviceWords(s.service), span = spanWords(b.start, b.end), actual = D(b.amount).toFixed(2)
    const c = s.yearly ? null : billCheck(s, b, x)
    if (!c) return [{ bill: b.id, what, span, actual, expected: null, why: s.yearly ? 'It covers a whole year, so there is no month to compare.' : sharesDays(s, b) ? 'Another bill covers some of the same days, so this one alone cannot be set against the forecast of the whole.' : 'There is no bill from a year before to compare it with.' }]
    const u = usual(s, b, x.units), answer = x.answers.find((a) => a.billId === b.id) ?? null
    return [{
      bill: b.id, what, span, actual, expected: c.expected, gap: c.gap, price: c.price, units: c.units, rest: c.rest, unit: s.unit,
      basis: c.run ? `Expected is the forecast kept on ${dayWords(c.run.madeAt.slice(0, 10))}, before this bill.` : 'No forecast was kept before this bill, so expected is worked out again from the bills a year before.',
      noUnits: c.units == null ? 'The records do not give the units made in both years, so any change in them is part of the rest.' : null,
      noPrice: c.price == null ? 'The bills give no quantity, so price cannot be split out.' : null,
      ask: 'out' in u ? u.out : null,
      said: 'why' in u ? u.why : u.out ? `The last three months' use is ${D(u.moved).abs().toFixed(1)}% ${D(u.moved).isNegative() ? 'below' : 'above'} what this meter's own history points to.` : 'Nothing unusual.',
      usual: 'why' in u ? null : `The last three months of use are set together against the year before and how far this meter has moved in the past. ${CHECK_TESTED}`,
      answer: answer && { answer: answer.answer, note: answer.note, by: answer.by, on: dayWords(answer.at.slice(0, 10)) },
    }]
  })
}

/** One row for the bills that should be here by now, however many are late; null when none is. */
export function lateNow(ws: Workspace): { what: string; why: string } | null {
  const late = ws.forecast.base ? lateBills(ws.forecast.base) : []
  if (!late.length) return null
  const names = late.map((l) => serviceWords(l.service)).filter((n, i, a) => a.indexOf(n) === i)
  return {
    // Several services in three words; which, and since when, is in the why.
    what: names.length > 1 ? 'late utility bills' : `${names[0]} bill${late.length === 1 ? ' is' : 's are'} late`,
    why: late.map((l) => `the last ${serviceWords(l.service)} bill ends ${dayWords(l.since)}; the next was due about ${dayWords(l.due)}`).join('; '),
  }
}
