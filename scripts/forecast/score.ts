/** What every source is scored by: the typical miss, how often the range holds, and the three-month check. */
import fs from 'fs'
import { D, daysInMonth } from '@/lib/forecast/changes'
import { moves, rangeFactor, spreadOf, threeMonths, type Measure, type Rates } from '@/lib/forecast/range'

/** A CSV with a header row; quoted fields may hold commas and doubled quotes, never a line break. */
export function* csv(text: string): Generator<Record<string, string>> {
  const fields = (line: string) => [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) => (m[1] != null ? m[1].replace(/""/g, '"') : m[2]))
  let head: string[] | null = null
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue
    const f = fields(line)
    if (!head) head = f
    else yield Object.fromEntries(head.map((h, i) => [h, f[i] ?? '']))
  }
}

export const median = (xs: number[]) => { const a = [...xs].sort((p, q) => p - q); return a.length ? (a[(a.length - 1) >> 1] + a[a.length >> 1]) / 2 : NaN }
const pct = (x: number) => `${(100 * x).toFixed(1)}%`

/** 95% interval of a difference of medians, resampled by meter (400 draws, a fixed seed). */
function interval(by: Array<Array<[number, number]>>, of: (rows: Array<[number, number]>) => number): [number, number] {
  let seed = 20261224
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32 }
  const draws = Array.from({ length: 400 }, () => of(by.map(() => by[Math.floor(rnd() * by.length)]).flat())).sort((a, b) => a - b)
  return [draws[9], draws[389]]
}

/** The same interval for rows of [last year's miss, the other method's miss]: above zero, the other method is better. */
export const difference = (by: Array<Array<[number, number]>>) => interval(by, (r) => median(r.map((x) => x[0])) - median(r.map((x) => x[1])))

export function score(title: string, meters: Map<string, Partial<Record<Measure, Rates>>>, from: number, to: number) {
  const say: string[] = [title]
  for (const what of ['quantity', 'amount'] as const) {
    const miss: Array<Array<[number, number]>> = []
    const held = { month: new Map<number, [number, number]>(), year: new Map<number, [number, number]>() }
    const count = (m: Map<number, [number, number]>, y: number, ok: boolean) => { const c = m.get(y) ?? m.set(y, [0, 0]).get(y)!; c[0] += ok ? 1 : 0; c[1]++ }
    const wide: number[] = [], wideYear: number[] = []
    let judged = 0
    const alarm = { n: 0, out: 0, above: 0, j30: 0, j20: 0 }, alarmYears = new Map<number, [number, number]>()
    for (const m of meters.values()) {
      const rates = m[what]
      if (!rates?.size) continue
      const moved = moves(rates), mine: Array<[number, number]> = []
      for (const [t, r] of rates) {
        const y = Math.floor(t / 12), last = rates.get(t - 12)
        if (y < from || y > to || !last) continue
        const two = rates.get(t - 24), three = rates.get(t - 36)
        if (two && three) mine.push([last.plus(two).plus(three).div(3).div(r).minus(1).abs().toNumber(), last.div(r).minus(1).abs().toNumber()])
        // The range is made at the end of the year before, as a forecast of a whole year is.
        const s = spreadOf(rates, moved, y * 12)
        if ('why' in s) continue
        const f = rangeFactor(s, what, 'month')
        wide.push(f.minus(1).toNumber())
        count(held.month, y, r.gte(last.div(f)) && r.lte(last.times(f)))
      }
      if (mine.length) { miss.push(mine); judged++ }
      for (let y = from; y <= to; y++) {
        const s = spreadOf(rates, moved, y * 12)
        if (!('why' in s)) {
          const months = Array.from({ length: 12 }, (_, i) => i)
          if (months.every((i) => rates.has(y * 12 + i) && rates.has(y * 12 - 12 + i))) {
            const of = (k: number) => months.reduce((a, i) => a.plus(rates.get(k * 12 + i)!.times(daysInMonth(y, i + 1))), D(0))
            const f = rangeFactor(s, what, 'year'), a = of(y), b = of(y - 1)
            wideYear.push(f.minus(1).toNumber())
            count(held.year, y, a.gte(b.div(f)) && a.lte(b.times(f)))
          }
        }
        if (what !== 'quantity') continue
        for (let i = 0; i < 12; i++) {
          const t = y * 12 + i, a = threeMonths(rates, moved, t)
          if ('why' in a) continue
          alarm.n++
          if (a.out) alarm.out++
          if (a.out === 'above') alarm.above++
          count(alarmYears, y, a.out != null)
          if (a.actual.times('1.3').gt(a.high)) alarm.j30++
          if (a.actual.times('1.2').gt(a.high)) alarm.j20++
        }
      }
    }
    const all = miss.flat()
    if (!all.length && !wide.length) continue
    const share = (m: Map<number, [number, number]>) => { const v = [...m.values()]; return `${pct(v.reduce((a, c) => a + c[0], 0) / v.reduce((a, c) => a + c[1], 0))} of ${v.reduce((a, c) => a + c[1], 0)} (${[...m].sort((a, b) => a[0] - b[0]).map(([y, c]) => `${y} ${pct(c[0] / c[1])} of ${c[1]}`).join(', ')})` }
    const avg = (r: Array<[number, number]>) => median(r.map((x) => x[0])), lst = (r: Array<[number, number]>) => median(r.map((x) => x[1]))
    if (all.length) {
      const [lo, hi] = interval(miss, (r) => avg(r) - lst(r))
      say.push(`${what}: typical miss, average of three years ${(100 * avg(all)).toFixed(2)}%, last year ${(100 * lst(all)).toFixed(2)}% (${all.length} bills, ${judged} meters); last year better by ${(100 * lo).toFixed(2)} to ${(100 * hi).toFixed(2)} points, 95%`)
    }
    if (wide.length) say.push(`  month range held ${share(held.month)}; typical high end +${pct(median(wide))}`)
    if (wideYear.length) say.push(`  year range held ${share(held.year)}; typical high end +${pct(median(wideYear))}`)
    if (alarm.n) say.push(`  three months: false alarms ${pct(alarm.out / alarm.n)} of ${alarm.n} (above ${pct(alarm.above / alarm.n)}; ${[...alarmYears].map(([y, c]) => `${y} ${pct(c[0] / c[1])}`).join(', ')}); a 30% jump caught ${pct(alarm.j30 / alarm.n)}; a 20% jump ${pct(alarm.j20 / alarm.n)}`)
  }
  // Vitest keeps a passing test's console to itself: the score goes to the terminal and, when asked, to a file.
  process.stderr.write(say.join('\n') + '\n')
  if (process.env.SCORE_OUT) fs.appendFileSync(process.env.SCORE_OUT, say.join('\n') + '\n')
}
