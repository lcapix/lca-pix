#!/usr/bin/env node
/**
 * The load test (V2 Phase 8): many people reading one plant's books at once,
 * against a production build (`next build && next start`) on a throwaway
 * database, never a real one.
 *
 *   LOAD_BASE=http://localhost:3130 node scripts/ops/load-test.mjs [--users=20] [--seconds=60] [--target-p95=MS] [--max-errors=0.01]
 *
 * 1. Builds its plant through the app's own routes: a fresh account, its
 *    books (its first /w visit), WV0661's year as two utility bills (DOE
 *    ITAC, real figures), and IRS Publication 946's $5,100 asset with its
 *    opening entry, as tests/api-real/flows/f45-assets.test.ts does.
 * 2. Runs --users virtual people for --seconds, each looping over the reads
 *    a plant's people make in a working day (the company in /w, the plant
 *    map, the journal, bills, the benchmark, the checks, the readiness check,
 *    the forecast, the year-end control totals), each request from its own
 *    forwarded address. (R6.1 parked the trial balance and stock on hand.)
 *    Each virtual person is a person: their own account, added to the plant's
 *    company as its accountant (R6.3: the limits count per person, so one
 *    account for everyone would be one person at 20 times a person's pace).
 *    A virtual person loops with no pause, faster than anyone clicks, so the
 *    per-person defaults (600 reads a minute) can meet them: those 429s, and
 *    the year-end export's, are counted as limited, apart from errors.
 * 3. Prints, per route and overall, requests, errors, and latency p50, p95,
 *    p99 (ms), and requests a second.
 * Exit 1 when the overall p95 is over --target-p95 or the error rate over
 * --max-errors. The target is the plant's to set (BUILD_PLAN.md, Phase 8);
 * without one, the run reports and says no target was set.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { confirmationToken, invitationToken } from './outbox.mjs'
import { totpNow } from './totp.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const BASE = process.env.LOAD_BASE ?? 'http://localhost:3130'
// Local only, never a live server; https too, for the containers behind Caddy (R6.13 rehearsal).
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) throw new Error(`LOAD_BASE must be a local server, not ${BASE}`)
const opt = (k, d) => {
  const a = process.argv.slice(2).find((x) => x.startsWith(`--${k}=`))
  return a ? Number(a.slice(k.length + 3)) : d
}
const USERS = opt('users', 20)
const SECONDS = opt('seconds', 60)
const TARGET = opt('target-p95', null)
const MAX_ERRORS = opt('max-errors', 0.01)

let ipN = 0
const ip = () => `10.77.${Math.floor(++ipN / 250) % 250}.${ipN % 250}`
const log = (s) => process.stderr.write(`[load] ${s}\n`)

async function call(p, { method = 'GET', token, json } = {}) {
  const r = await fetch(BASE + p, {
    method,
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip(), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: json ? JSON.stringify(json) : undefined,
  })
  const t = await r.text()
  if (!r.ok) throw Object.assign(new Error(`${method} ${p} → ${r.status} ${t.slice(0, 200)}`), { status: r.status, limit: r.headers.get('x-ratelimit-limit') })
  return t ? JSON.parse(t) : null
}

// WV0661's year (DOE ITAC), as tests/fixtures/wv0661 extracted it with each value's cell.
const itac = JSON.parse(readFileSync(path.join(HERE, '..', '..', 'tests', 'fixtures', 'wv0661', 'itac.json'), 'utf8'))
const stream = (code) => itac.streams.find((s) => s.code === code)
const dollars = (c) => (Number(c) / 100).toFixed(2)
const cents = (code) => stream(code).costCents

// R6.11: the company asks its owner, admins and accountants for a second factor before the books open: an
// authenticator app, set up from its key (scripts/ops/totp.mjs makes the code the app would show).
async function addApp(token) {
  const { key } = await call('/api/auth/second-factor/app', { method: 'POST', token, json: {} })
  await call('/api/auth/second-factor/app/confirm', { method: 'POST', token, json: { code: totpNow(key) } })
}

async function buildPlant() {
  const email = `load-${Date.now().toString(36)}@example.test`
  const password = `Load-${Math.random().toString(36).slice(2)}-Aa1!`
  await call('/api/auth/signup', { method: 'POST', json: { email, password, full_name: 'Load Test' } })
  const { token } = await call('/api/auth/verify-email', { method: 'POST', json: { token: await confirmationToken(email), password } })
  await addApp(token)
  const as = (p, o = {}) => call(p, { token, ...o })
  await as('/api/w') // a company's first /w visit sets its books up, as V2 does (POST /api/books is on v2-parked)
  await as('/api/books/periods', { method: 'POST', json: { year: 2024 } })
  await as('/api/books/periods', { method: 'POST', json: { year: 2025 } })
  const accounts = Object.fromEntries((await as('/api/books/accounts')).accounts.map((a) => [a.account_number, a.account_id]))
  // R6.1 (doc 15): the opening route is on branch v2-parked. IRS Publication 946's $5,100 asset comes in through the
  // assets route with its opening entry, as tests/api-real/flows/f45-assets.test.ts brings it in.
  await as('/api/books/assets', { method: 'POST', json: { asset_name: 'IRS Publication 946 (2025): $5,100 over 17 years', acquired_on: '2024-01-01', cost: '5100.00', method: 'straight_line', life_months: 204 } })
  await as('/api/books/entries', { method: 'POST', json: { posting_date: '2024-01-01', is_opening: true, memo: 'Opening balance: the asset', lines: [{ account_id: accounts['1500'], debit: '5100.00' }, { account_id: accounts['3000'], credit: '5100.00' }] } })
  const facility = (await as('/api/books/cost-centers')).cost_centers[0].facility_id
  await as(`/api/books/facilities/${facility}`, { method: 'PUT', json: { region_code: 'RFCW', naics_code: '332813' } })
  const vendor = (await as('/api/books/vendors', { method: 'POST', json: { name: 'Electric and gas utility (ITAC does not name it)' } })).vendor.id
  const meter = async (service_kind, unit) => (await as('/api/books/meters', { method: 'POST', json: { facility_id: facility, service_kind, unit } })).meter.meter_id
  await as('/api/books/utility-bills', {
    method: 'POST',
    json: {
      vendor_id: vendor, meter_id: await meter('electricity', 'kWh'), bill_number: 'WV0661 electricity', bill_date: '2024-12-31',
      lines: [
        { charge_type: 'energy', amount: dollars(cents('EC')), quantity: stream('EC').usage, unit: 'kWh' },
        { charge_type: 'demand', amount: dollars(cents('ED')), quantity: stream('ED').usage, unit: 'kW-month' },
        { charge_type: 'fixed', amount: dollars(cents('EF')) },
      ],
    },
  })
  await as('/api/books/utility-bills', {
    method: 'POST',
    json: { vendor_id: vendor, meter_id: await meter('naturalGas', 'MMBtu'), bill_number: 'WV0661 gas', bill_date: '2024-12-31', lines: [{ charge_type: 'energy', amount: dollars(cents('E2')), quantity: stream('E2').usage, unit: 'MMBtu' }] },
  })
  await as('/api/books/depreciation-runs', { method: 'POST', json: { through: '2024-12-31' } })
  // The plant's people: each signs up (from their own address), is invited as its accountant and accepts from the
  // email (R6.6), which makes the company the one they act for.
  const orgId = (await as('/api/orgs')).current.org_id
  const people = []
  for (let i = 0; i < USERS; i++) {
    const who = { email: `load-${Date.now().toString(36)}-p${i}@example.test`, password: `Load-${Math.random().toString(36).slice(2)}-Aa1!` }
    await call('/api/auth/signup', { method: 'POST', json: { ...who, full_name: `Load Test person ${i + 1}` } })
    const signed = await call('/api/auth/verify-email', { method: 'POST', json: { token: await confirmationToken(who.email), password: who.password } })
    await addApp(signed.token) // an accountant needs one too (R6.11)
    await as('/api/orgs/members', { method: 'POST', json: { email: who.email, org_role: 'accountant' } })
    await call('/api/invitations/accept', { method: 'POST', token: signed.token, json: { token: await invitationToken(who.email) } })
    await call('/api/orgs/current', { method: 'POST', token: signed.token, json: { org_id: orgId } })
    people.push(signed.token)
  }
  return { token, facility, people }
}

const pct = (xs, p) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))])
}

const plant = await buildPlant()
log('plant built through the routes; loading')
const READS = [
  '/api/w',
  '/api/books/entries?from=2024-01-01&to=2024-12-31',
  '/api/books/bills',
  '/api/w/plant-map',
  `/api/books/benchmarks?facility_id=${plant.facility}&from=2024-01-01&to=2024-12-31`,
  '/api/books/checks?from=2024-01-01&to=2024-12-31',
  '/api/books/readiness?from=2024-01-01&to=2024-12-31',
  '/api/books/forecast?as_of=2024-12-31',
  '/api/books/year-end?fiscal_year=2024&format=json',
]
// The year-end set is an export: 60 an hour per person (RATE_LIMITS.exports, SECURITY_PLAN.md S7, since 4f73f98). One
// person reading it in a loop meets that limit by design; a person looping with no pause can meet the default of 600
// reads a minute (R6.3, middleware.ts). Those 429s are counted as limited, by the limit each one names, apart from errors.
const LIMITS = { 60: 'RATE_LIMITS.exports: 60 an hour per person', 600: 'RATE_LIMITS.reads: 600 a minute per person' }
const results = new Map(READS.map((r) => [r.split('?')[0], { ms: [], errors: 0, limited: 0, limits: new Set() }]))
const until = Date.now() + SECONDS * 1000
async function person(i) {
  for (let k = i; Date.now() < until; k++) {
    const p = READS[k % READS.length]
    const r = results.get(p.split('?')[0])
    const t = performance.now()
    try {
      await call(p, { token: plant.people[i] })
      r.ms.push(performance.now() - t)
    } catch (e) {
      if (e.status === 429 && LIMITS[e.limit]) { r.limited++; r.limits.add(LIMITS[e.limit]) }
      else r.errors++
    }
  }
}
const started = Date.now()
await Promise.all(Array.from({ length: USERS }, (_, i) => person(i)))
const elapsed = (Date.now() - started) / 1000

const all = [...results.values()].flatMap((r) => r.ms)
const errors = [...results.values()].reduce((t, r) => t + r.errors, 0)
const limited = [...results.values()].reduce((t, r) => t + r.limited, 0)
const report = {
  base: BASE,
  users: USERS,
  seconds: Number(elapsed.toFixed(1)),
  routes: [...results.entries()].map(([route, r]) => ({ route, requests: r.ms.length + r.errors + r.limited, errors: r.errors, ...(r.limited ? { limited: r.limited, limits: [...r.limits] } : {}), p50: pct(r.ms, 50), p95: pct(r.ms, 95), p99: pct(r.ms, 99) })),
  overall: { requests: all.length + errors + limited, errors, limited, error_rate: Number((errors / Math.max(1, all.length + errors)).toFixed(4)), per_second: Number(((all.length + errors) / elapsed).toFixed(1)), p50: pct(all, 50), p95: pct(all, 95), p99: pct(all, 99) },
  target: TARGET === null ? 'none set: the load target is the plant\'s to set (BUILD_PLAN.md, Phase 8)' : { p95_ms: TARGET, max_error_rate: MAX_ERRORS },
}
console.log(JSON.stringify(report, null, 2))
const over = (TARGET !== null && report.overall.p95 > TARGET) || report.overall.error_rate > MAX_ERRORS
if (over) log(`over: p95 ${report.overall.p95} ms${TARGET !== null ? ` (target ${TARGET})` : ''}, error rate ${report.overall.error_rate} (max ${MAX_ERRORS})`)
process.exit(over ? 1 : 0)
