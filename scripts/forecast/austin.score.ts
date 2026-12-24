/**
 * A forecast from output against last year's same month, at Austin Water's five plants (public domain). Energy is the
 * published kWh per million gallons times the published million gallons, a day. Fixed before the first run: a month is
 * the same month a year before, plus what one unit takes x the change in output; what one takes is the least-squares
 * slope of kWh on output, both as changes since the year before, over the months before the forecast year (twelve or
 * more, never below zero). The output is the real one, as if the plan had been right. Resampled by plant and year.
 */
import fs from 'fs'
import path from 'path'
import { it } from 'vitest'
import { daysInMonth } from '@/lib/forecast/changes'
import { csv, difference, median } from './score'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
it('scores the plants', () => {
  const read = (file: string, column: string) => {
    const all = new Map<string, Map<number, number>>()
    for (const r of csv(fs.readFileSync(path.join(process.env.FORECAST_DATA ?? 'forecast-data', 'open/austin', file), 'utf8'))) {
      const v = Number(r[column].replace(/,/g, '')), t = Number(r.year) * 12 + MONTHS.indexOf(r.month)
      if (v > 0) (all.get(r.plant) ?? all.set(r.plant, new Map()).get(r.plant)!).set(t, v)
    }
    return all
  }
  const each = read('kwh_per_mg.csv', 'kwh_per_mg_treated'), made = new Map([...read('water_mg.csv', 'mg_treated'), ...read('wastewater_mg.csv', 'mg_treated')])
  const out: string[] = []
  for (const [plant, per] of each) {
    const mg = made.get(plant)
    if (!mg) continue
    const day = (t: number) => daysInMonth(Math.floor(t / 12), (t % 12) + 1)
    const use = new Map([...per].filter(([t]) => mg.has(t)).map(([t, k]) => [t, { x: mg.get(t)! / day(t), y: (k * mg.get(t)!) / day(t) }]))
    const moves = [...use].filter(([t]) => use.has(t - 12)).map(([t, u]) => ({ t, dx: u.x - use.get(t - 12)!.x, dy: u.y - use.get(t - 12)!.y }))
    const years = new Map<number, Array<[number, number]>>()
    for (const { t, dx } of moves) {
      const y = Math.floor(t / 12), known = moves.filter((m) => m.t < y * 12)
      if (known.length < 12) continue
      const slope = Math.max(0, known.reduce((a, m) => a + m.dx * m.dy, 0) / known.reduce((a, m) => a + m.dx * m.dx, 0))
      const last = use.get(t - 12)!.y, real = use.get(t)!.y
      ;(years.get(y) ?? years.set(y, []).get(y)!).push([Math.abs(last / real - 1), Math.abs((last + slope * dx) / real - 1)])
    }
    const rows = [...years.values()].flat(), [lo, hi] = difference([...years.values()])
    out.push(`${plant}: ${rows.length} months, last year ${(100 * median(rows.map((r) => r[0]))).toFixed(2)}%, from output ${(100 * median(rows.map((r) => r[1]))).toFixed(2)}%, better by ${(100 * lo).toFixed(2)} to ${(100 * hi).toFixed(2)} points, 95%`)
  }
  process.stderr.write(out.join('\n') + '\n')
  if (process.env.SCORE_OUT) fs.appendFileSync(process.env.SCORE_OUT, out.join('\n') + '\n')
})
