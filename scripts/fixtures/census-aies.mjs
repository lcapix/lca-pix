#!/usr/bin/env node
/**
 * Census Annual Integrated Economic Survey, 2024, table AIES31BASIC01.
 * Reads the published zip already saved under ~/lca/corpus/census (public
 * domain, CC0). Checks its sha256, then writes the six cost items and their
 * sampling errors for every 6-digit NAICS code in the United States.
 * Nothing calls Census at run time.
 *
 *   node scripts/fixtures/census-aies.mjs [path/to/AIES31BASIC01_2024.zip]
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = path.join(ROOT, 'lib', 'checks', 'census-aies-2024.json')
const ZIP = process.argv[2] ?? path.join(os.homedir(), 'lca', 'corpus', 'census', 'AIES31BASIC01_2024.zip')
const SHA = '62e2d1919c021a59cfbe9813b440f26f9c36dae95fa089232917bc79d964c687'

const ITEMS = [
  ['revenue', 'RCPT_TOT_VAL', 'RCPT_TOT_CV'],
  ['operating_expenses', 'EXPS_TOT_DVAL', 'EXPS_TOT_CV'],
  ['payroll', 'PAY_ANN_VAL', 'PAY_ANN_CV'],
  ['materials', 'EXPS_CSTMTOT_DVAL', 'EXPS_CSTMTOT_CV'],
  ['electricity', 'EXPS_ELEC_VAL', 'EXPS_ELEC_CV'],
  ['fuels', 'EXPS_FUEL_VAL', 'EXPS_FUEL_CV'],
]

const bytes = readFileSync(ZIP)
const sha = createHash('sha256').update(bytes).digest('hex')
if (sha !== SHA) {
  console.error(`sha256 ${sha} does not match the logged file ${SHA}`)
  process.exit(1)
}

// The Census zip stores sizes in data descriptors, so read each member with unzip.
const member = (name) => execFileSync('unzip', ['-p', ZIP, name])
const dat = member('AIES31BASIC01.dat')
const fields = member('AIES31BASIC01_FIELDS.txt')
if (!dat || !fields) {
  console.error('the zip does not hold AIES31BASIC01.dat and its field list')
  process.exit(1)
}
const names = fields
  .toString('latin1')
  .split(/\r?\n/)
  .slice(1)
  .filter(Boolean)
  .map((line) => line.split('|')[0])
const at = (name) => {
  const i = names.indexOf(name)
  if (i < 0) throw new Error(`no field ${name}`)
  return i
}
const num = (cell) => {
  if (cell === undefined || cell === '' || cell === 'D' || cell === 'S' || cell === 'N') return null
  const n = Number(cell)
  return Number.isFinite(n) ? n : null
}

const industries = {}
for (const line of dat.toString('latin1').split(/\r?\n/)) {
  if (!line) continue
  const c = line.split('|')
  if (c[at('GEO_ID')] !== '0100000US' || c[at('INDLEVEL')] !== '6') continue
  const naics = c[at('NAICS2017')]
  if (!/^\d{6}$/.test(naics)) continue
  const row = { label: c[at('NAICS2017_LABEL')] }
  for (const [key, value, cv] of ITEMS) {
    row[key] = num(c[at(value)])
    row[`${key}_cv`] = num(c[at(cv)])
  }
  industries[naics] = row
}

const out = {
  source: 'U.S. Census Bureau, Annual Integrated Economic Survey',
  table: 'AIES31BASIC01',
  title: 'Manufacturing: Summary Statistics for Industry Groups and Industries for Employer Firms in the U.S.',
  year: 2024,
  released: '2026-09-03',
  accessed: '2026-10-27',
  url: 'https://www2.census.gov/programs-surveys/aies/data/2024/AIES31BASIC01.zip',
  sha256: sha,
  units: 'thousands of dollars',
  geography: 'United States',
  industries,
}
writeFileSync(OUT, `${JSON.stringify(out)}\n`)
const plating = industries['332813']
console.log(`wrote ${OUT}: ${Object.keys(industries).length} industries. NAICS 332813 revenue ${plating?.revenue}, operating expenses ${plating?.operating_expenses}.`)
