/**
 * The forecast and the bill check, scored with the product's own functions (lib/forecast/range.ts) on NYCHA bills.
 *   FORECAST_DATA=<folder> HALF=0|1 FROM=2020 npx vitest run --config vitest.forecast.config.ts nycha
 * A bill counts when it covers 20 to 45 days and is the meter's only bill centred on its month, as a daily rate above
 * 1 kWh or $0.50 (the sprint's baseline test, the same rule for every method). Meters are
 * split by sha256('t1:' + meter): half 0 taught the constants (to 2017), half 1 was kept for the test. SOURCE=gas
 * reads the heating gas bills instead.
 */
import { createHash } from 'crypto'
import fs from 'fs'
import path from 'path'
import { it } from 'vitest'
import { D } from '@/lib/forecast/changes'
import { monthNo, type Measure, type Rates } from '@/lib/forecast/range'
import { csv, score } from './score'

const gas = process.env.SOURCE === 'gas'
const file = path.join(process.env.FORECAST_DATA ?? 'forecast-data', gas ? 'open/nycgas/gas.csv' : 'open/nycha/bills.csv')
const half = process.env.HALF ?? '1', from = Number(process.env.FROM ?? 2020), to = Number(process.env.TO ?? 2025)

it('scores the bills', () => {
  const DAY = 86_400_000
  const groups = new Map<string, Array<{ meter: string; t: number; days: number; quantity: string; amount: string }>>()
  for (const r of csv(fs.readFileSync(file, 'utf8'))) {
    const meter = r.meter_number.trim(), a = Date.parse(r.service_start_date + 'Z'), b = Date.parse(r.service_end_date + 'Z'), days = Math.round((b - a) / DAY)
    if (!meter || ['NONE', '0'].includes(meter.toUpperCase()) || !(days >= 20 && days <= 45)) continue
    if (half !== 'all' && String(parseInt(createHash('sha256').update('t1:' + meter).digest('hex').slice(-1), 16) % 2) !== half) continue
    const mid = new Date((a + b) / 2), t = monthNo(mid.getUTCFullYear(), mid.getUTCMonth() + 1), k = `${meter}|${t}`
    const g = groups.get(k) ?? groups.set(k, []).get(k)!
    g.push({ meter, t, days, quantity: gas ? r.consumption_therms : r.consumption_kwh, amount: r.current_charges })
  }
  const meters = new Map<string, Record<Measure, Rates>>()
  for (const g of groups.values()) {
    if (g.length !== 1) continue
    const [x] = g, m = meters.get(x.meter) ?? meters.set(x.meter, { quantity: new Map(), amount: new Map() }).get(x.meter)!
    for (const [what, floor] of [['quantity', 1], ['amount', 0.5]] as const) if (x[what] && Number(x[what]) / x.days > floor) m[what].set(x.t, D(x[what]).div(x.days))
  }
  score(`${gas ? 'NYCHA gas' : 'NYCHA electricity'}, half ${half}, ${from} to ${to}`, meters, from, to)
})
