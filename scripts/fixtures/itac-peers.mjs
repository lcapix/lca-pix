#!/usr/bin/env node
/**
 * Peer benchmarks from the DOE ITAC workbook (V2 Phase 7): for every plant
 * assessed from FY2015 on, its share of electricity cost that is not kWh
 * (demand and fees over all three), its energy cost per dollar of sales, its
 * kWh per production hour, and what it paid per kWh and per MMBtu of gas;
 * then, by NAICS (six and four digits) and by size within four digits, how
 * many plants, the 25th, 50th and 75th percentiles (linear between ranks).
 * Only these aggregates are written, to lib/checks/itac-peers.json.
 *
 *   node scripts/fixtures/itac-peers.mjs [path/to/ITAC_Database.xlsx]
 *
 * The workbook is public DOE data (https://itac.university/download), kept out
 * of the repo; its SHA-256 is recorded. Rerunning on it writes the same file.
 */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const XLSX = require('xlsx')

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = path.join(ROOT, 'lib', 'checks', 'itac-peers.json')
const WORKBOOK = process.argv[2] ?? path.join(os.homedir(), 'lca', 'corpus', 'itac', 'ITAC_Database_20260830.xlsx')
const FROM_FY = 2015
// Energy streams by ITAC code: electricity (consumption, demand, fees) and fuels E2 to E12.
const ENERGY = ['EC', 'ED', 'EF', 'E2', 'E3', 'E4', 'E5', 'E6', 'E7', 'E8', 'E9', 'E10', 'E11', 'E12']
const SIZES = [
  { band: 'under 50 employees', test: (e) => e < 50 },
  { band: '50 to 249 employees', test: (e) => e >= 50 && e < 250 },
  { band: '250 employees or more', test: (e) => e >= 250 },
]

const bytes = readFileSync(WORKBOOK)
const wb = XLSX.read(bytes, { sheets: ['ASSESS'], dense: true })
const grid = XLSX.utils.sheet_to_json(wb.Sheets.ASSESS, { header: 1, defval: null })
const header = grid[0]
const at = (k) => header.indexOf(k)
const v = (r, k) => (at(k) >= 0 ? r[at(k)] : null)
const num = (x) => (x === null || x === '' || !Number.isFinite(Number(x)) ? null : Number(x))
const all = grid.slice(1).filter((r) => v(r, 'ID'))

const metrics = (r) => {
  const ec = num(v(r, 'EC_plant_cost'))
  const ed = num(v(r, 'ED_plant_cost')) ?? 0
  const ef = num(v(r, 'EF_plant_cost')) ?? 0
  const kwh = num(v(r, 'EC_plant_usage'))
  const gas = num(v(r, 'E2_plant_cost'))
  const mmbtu = num(v(r, 'E2_plant_usage'))
  const sales = num(v(r, 'SALES'))
  const hours = num(v(r, 'PRODHOURS'))
  const energy = ENERGY.reduce((t, c) => t + (num(v(r, `${c}_plant_cost`)) ?? 0), 0)
  return {
    non_kwh_share: ec && ec > 0 ? (ed + ef) / (ec + ed + ef) : null,
    energy_cost_per_sales: sales && sales > 0 && energy > 0 ? energy / sales : null,
    kwh_per_production_hour: kwh && kwh > 0 && hours && hours > 0 ? kwh / hours : null,
    electricity_cost_per_kwh: ec && ec > 0 && kwh && kwh > 0 ? ec / kwh : null,
    gas_cost_per_mmbtu: gas && gas > 0 && mmbtu && mmbtu > 0 ? gas / mmbtu : null,
  }
}
const KEYS = ['non_kwh_share', 'energy_cost_per_sales', 'kwh_per_production_hour', 'electricity_cost_per_kwh', 'gas_cost_per_mmbtu']

const quantile = (sorted, p) => {
  const h = (sorted.length - 1) * p
  const lo = Math.floor(h)
  return sorted[lo] + (h - lo) * ((sorted[Math.min(lo + 1, sorted.length - 1)]) - sorted[lo])
}
const round = (x) => Number(x.toPrecision(6))
const summarise = (rows) =>
  Object.fromEntries(
    KEYS.map((k) => {
      const xs = rows.map((r) => r.m[k]).filter((x) => x !== null).sort((a, b) => a - b)
      return [k, xs.length ? { n: xs.length, p25: round(quantile(xs, 0.25)), median: round(quantile(xs, 0.5)), p75: round(quantile(xs, 0.75)) } : { n: 0 }]
    }),
  )

const recent = all.filter((r) => (num(v(r, 'FY')) ?? 0) >= FROM_FY).map((r) => ({ naics: String(v(r, 'NAICS') ?? ''), employees: num(v(r, 'EMPLOYEES')), m: metrics(r) }))
const groups = {}
const add = (key, row) => (groups[key] ??= []).push(row)
for (const r of recent) {
  if (!/^\d{6}$/.test(r.naics)) continue
  add(`naics6:${r.naics}`, r)
  add(`naics4:${r.naics.slice(0, 4)}`, r)
  const size = r.employees === null ? null : SIZES.find((s) => s.test(r.employees))
  if (size) add(`naics4:${r.naics.slice(0, 4)}|${size.band}`, r)
}
const out = {
  source: 'DOE Industrial Training and Assessment Centers database, ASSESS sheet',
  url: 'https://itac.university/download',
  workbook: path.basename(WORKBOOK),
  sha256: createHash('sha256').update(bytes).digest('hex'),
  plants_in_workbook: all.length,
  from_fiscal_year: FROM_FY,
  plants_from_fiscal_year: recent.length,
  quantiles: 'linear between ranks (the 25th, 50th and 75th percentiles)',
  size_bands: SIZES.map((s) => s.band),
  all: summarise(recent),
  groups: Object.fromEntries(Object.keys(groups).sort().filter((k) => groups[k].length >= 5).map((k) => [k, { plants: groups[k].length, ...summarise(groups[k]) }])),
}
writeFileSync(OUT, `${JSON.stringify(out)}\n`)
console.log(`wrote ${OUT}: ${Object.keys(out.groups).length} groups of 5 or more plants from ${recent.length} assessed since FY${FROM_FY}`)
