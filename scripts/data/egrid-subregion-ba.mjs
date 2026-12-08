#!/usr/bin/env node
/**
 * Writes scripts/factor-import/data/egrid2023-subregion-ba.json: for each eGRID subregion, the balancing authorities its
 * power plants report to and their 2023 net generation (MWh), from EPA's eGRID2023 data file (revision 2, 2025-06-12),
 * sheet PLNT23: subregion (SUBRGN), balancing authority (BACODE, BANAME) and annual net generation (PLNGENAN). The R1
 * factor build (build_uslci_factors.py) weights the US Electricity Baseline's balancing-authority grid mixes by these
 * shares to give each subregion its non-carbon impact categories (doc 14, R1). Plants with no generation figure, or a
 * negative one (pumped storage), are left out and counted.
 *
 *   node scripts/data/egrid-subregion-ba.mjs ~/lca/corpus/green-e/egrid2023_data_rev2.xlsx
 */
import * as XLSX from 'xlsx'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const file = process.argv[2]
if (!file) throw new Error('give the eGRID data file (xlsx)')
const bytes = fs.readFileSync(file)
const sha = crypto.createHash('sha256').update(bytes).digest('hex')
const wb = XLSX.read(bytes, { type: 'buffer', sheets: ['PLNT23'] })
const rows = XLSX.utils.sheet_to_json(wb.Sheets.PLNT23, { header: 1, defval: null })
const h = rows[1]
const col = (k) => { const i = h.indexOf(k); if (i < 0) throw new Error(`no column ${k} in PLNT23`); return i }
const R = col('SUBRGN'), B = col('BACODE'), N = col('BANAME'), G = col('PLNGENAN')
const by = {}
const left = { noGeneration: 0, negative: 0, noBa: 0 }
for (const r of rows.slice(2)) {
  if (!r[R]) continue
  const g = typeof r[G] === 'number' ? r[G] : null
  if (g === null) { left.noGeneration++; continue }
  if (g <= 0) { left.negative++; continue }
  if (!r[B]) { left.noBa++; continue }
  const s = (by[r[R]] ??= {})
  const e = (s[r[B]] ??= { name: r[N], mwh: 0, plants: 0 })
  e.mwh += g
  e.plants++
}
const out = {
  source: 'EPA eGRID2023 data file, revision 2 (2025-06-12), sheet PLNT23',
  file: path.basename(file),
  sha256: sha,
  left_out: left,
  subregions: Object.fromEntries(Object.keys(by).sort().map((k) => [k, Object.entries(by[k]).map(([code, v]) => ({ code, name: v.name, mwh: Math.round(v.mwh), plants: v.plants })).sort((a, b) => b.mwh - a.mwh)])),
}
const dest = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'factor-import', 'data', 'egrid2023-subregion-ba.json')
fs.writeFileSync(dest, JSON.stringify(out, null, 1) + '\n')
console.log(`wrote ${dest}: ${Object.keys(by).length} subregions; left out`, left)
