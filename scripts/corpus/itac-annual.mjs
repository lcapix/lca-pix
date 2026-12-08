#!/usr/bin/env node
/**
 * The Stage 4 gate's two plants (TT0355, GT1003) as a plant would hold its year: each DOE ITAC record
 * (corpus/itac/ITAC_Database_20260830.xlsx, sheet ASSESS) written as a workbook of two tabs, values unchanged.
 *   Energy:     one row per energy stream the record states (EC electricity used, ED demand, EF fees, E2 natural gas,
 *               E3 LPG, ... E12), its usage, unit and cost, named in ITAC's own words (the Terms sheet), with the cells
 *               it came from. The record's water and waste streams (W codes) are not energy and are left out.
 *   Production: the plant's products, production level, its units as ITAC's code, and hours, as the record gives them.
 * Each tab opens with a one-cell note: the record gives ITAC's fiscal year and no dates. Nothing is filled in that the
 * record does not have: a blank cell stays blank.
 *
 *   node scripts/corpus/itac-annual.mjs   writes ../corpus/itac/<plant>-annual-records.xlsx for each plant
 */
import XLSX from 'xlsx'
import fs from 'node:fs'
import path from 'node:path'

const DIR = path.resolve(process.cwd(), '..', 'corpus', 'itac')
const SOURCE = 'ITAC_Database_20260830.xlsx'
// R2: the plants and where they go may be named (the base plant's folder); by default the Stage 4 gate's two, as before.
const PLANTS = process.argv.slice(2).length ? process.argv.slice(2) : ['TT0355', 'GT1003']
const OUT = process.env.ITAC_OUT ? path.resolve(process.env.ITAC_OUT) : DIR
const ENERGY = ['EC', 'ED', 'EF', 'E2', 'E3', 'E4', 'E5', 'E6', 'E7', 'E8', 'E9', 'E10', 'E11', 'E12']

const wb = XLSX.read(fs.readFileSync(path.join(DIR, SOURCE)), { dense: true, sheets: ['ASSESS', 'Terms'] })
const rows = XLSX.utils.sheet_to_json(wb.Sheets.ASSESS, { header: 1, defval: null, raw: true })
const head = rows[0]
// The Terms sheet: ASSESS field name in column A, its meaning in column B.
const terms = new Map(XLSX.utils.sheet_to_json(wb.Sheets.Terms, { header: 1, defval: null }).filter((r) => r[0]).map((r) => [String(r[0]), r[1] == null ? null : String(r[1])]))
const col = (k) => head.indexOf(k)
const blank = (v) => v === null || v === undefined || v === ''

for (const id of PLANTS) {
  const i = rows.findIndex((r) => r[col('ID')] === id)
  if (i < 0) throw new Error(`${id} is not in ${SOURCE}`)
  const r = rows[i]
  const at = (k) => (col(k) < 0 ? null : r[col(k)])
  const cell = (k) => `${k} (${XLSX.utils.encode_col(col(k))}${i + 1})`
  const fy = at('FY')
  const where = `DOE ITAC assessment ${id}, ${SOURCE}, sheet ASSESS, row ${i + 1}`

  const energy = [[`${where}: the fiscal year ${fy} totals as the record states them. The record gives ITAC's fiscal year and no dates. Energy streams only (the record's water and waste streams are left out).`], [], ['ITAC code', 'Stream', 'Fiscal year', 'Usage', 'Unit', 'Cost ($)', 'ITAC cells']]
  for (const c of ENERGY) {
    const usage = at(`${c}_plant_usage`), cost = at(`${c}_plant_cost`)
    if (blank(usage) && blank(cost)) continue
    const usageTerm = terms.get(`${c}_plant_usage`) ?? null, costTerm = terms.get(`${c}_plant_cost`) ?? null
    // The unit is the one ITAC's own term for the usage gives, in its brackets ("(kWh)", "(MMBtu)").
    const unit = blank(usage) ? null : /\(([^)]+)\)\s*$/.exec(usageTerm ?? '')?.[1] ?? null
    const cells = [blank(usage) ? null : cell(`${c}_plant_usage`), blank(cost) ? null : cell(`${c}_plant_cost`)].filter(Boolean).join(', ')
    energy.push([c, (blank(usage) ? costTerm : usageTerm) ?? c, fy, blank(usage) ? null : usage, unit, blank(cost) ? null : cost, `row ${i + 1}: ${cells}`])
  }

  const production = [[`${where}: the plant's production for fiscal year ${fy} as the record states it. The record gives ITAC's fiscal year and no dates. Production level units is ITAC's code, as the record gives it.`], [], ['Product', 'Fiscal year', 'Production level', 'Production level units (ITAC code)', 'Production hours', 'ITAC cells']]
  const prodCells = ['PRODUCTS', 'PRODLEVEL', 'PRODUNITS', 'PRODHOURS'].filter((k) => !blank(at(k))).map(cell).join(', ')
  production.push([at('PRODUCTS'), fy, at('PRODLEVEL'), at('PRODUNITS'), at('PRODHOURS'), `row ${i + 1}: ${prodCells}`])

  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(energy), 'Energy')
  // R2: ITAC_TABS=Energy writes the energy tab alone (the base plant's production comes from its own log instead).
  const energyOnly = process.env.ITAC_TABS === 'Energy'
  if (!energyOnly) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(production), 'Production')
  const out = path.join(OUT, `${id}-${energyOnly ? 'energy-records' : 'annual-records'}.xlsx`)
  fs.writeFileSync(out, XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }))
  console.log('wrote', out)
  for (const row of [...energy, ...production]) console.log('  ', JSON.stringify(row))
}
