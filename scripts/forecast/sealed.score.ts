/** The sealed non-housing sources (scripts/forecast/sealed.py), by the test and the product functions of the NYCHA score. */
import fs from 'fs'
import path from 'path'
import { it } from 'vitest'
import { D } from '@/lib/forecast/changes'
import type { Measure, Rates } from '@/lib/forecast/range'
import { csv, score } from './score'

it('scores the sealed sources', () => {
  const sources = new Map<string, Map<string, Record<Measure, Rates>>>()
  for (const r of csv(fs.readFileSync(path.join(process.env.FORECAST_DATA ?? 'forecast-data', 'sealed-months.csv'), 'utf8'))) {
    const meters = sources.get(r.source) ?? sources.set(r.source, new Map()).get(r.source)!
    const m = meters.get(r.customer) ?? meters.set(r.customer, { quantity: new Map(), amount: new Map() }).get(r.customer)!
    if (Number(r.kwh_day) > 1) m.quantity.set(Number(r.t), D(r.kwh_day))
    if (Number(r.usd_day) > 0.5) m.amount.set(Number(r.t), D(r.usd_day))
  }
  for (const [name, meters] of sources) score(`${name}, sealed, ${meters.size} customers`, meters, 2013, 2025)
})
