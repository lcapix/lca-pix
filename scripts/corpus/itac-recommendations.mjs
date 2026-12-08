#!/usr/bin/env node
/**
 * A plant's energy-assessment recommendations as the plant would keep them in Excel: its rows of the DOE ITAC
 * database's RECC sheet, one tab, every value as RECC holds it (numbers as numbers, an empty cell where RECC has none).
 * The headers are decoded from the workbook's own Terms sheet, each with RECC's column code kept in brackets so a value
 * traces back to its column; the four resource groups share their Terms wording ("Units conserved"), so each is named
 * by its group (Primary, Secondary, Tertiary, Quaternary), as the group's code column is. No value is added or changed.
 * Used by Stage 5's Plan (the cuts, each with its cost and $ saved as ITAC gives them).
 *
 *   node scripts/corpus/itac-recommendations.mjs TT0355 GT1003
 *     writes ../corpus/itac/<plant>-recommendations.xlsx and prints the RECC rows each came from
 */
import XLSX from 'xlsx'
import fs from 'node:fs'
import path from 'node:path'

const DIR = path.resolve(process.cwd(), '..', 'corpus', 'itac')
const SOURCE = path.join(DIR, 'ITAC_Database_20260830.xlsx')
const plants = process.argv.slice(2)
if (!plants.length || plants.some((p) => !/^[A-Z]{2}\d{4}$/.test(p))) {
  console.error('usage: node scripts/corpus/itac-recommendations.mjs <plant id like TT0355> ...')
  process.exit(1)
}

const wb = XLSX.read(fs.readFileSync(SOURCE), { type: 'buffer', dense: true, sheets: ['RECC', 'Terms'] })
const recc = XLSX.utils.sheet_to_json(wb.Sheets.RECC, { header: 1, defval: null, raw: true })
const header = recc[0].map(String)
// The Terms sheet: ASSESS's terms in columns A and B, RECC's in D and E.
const terms = new Map()
for (const r of XLSX.utils.sheet_to_json(wb.Sheets.Terms, { header: 1, defval: null, raw: true }).slice(1)) if (r[3]) terms.set(String(r[3]), String(r[4] ?? ''))
const missing = header.filter((h) => !terms.has(h))
if (missing.length) throw new Error(`RECC columns with no Terms entry: ${missing.join(', ')}`)
const GROUP = { P: 'Primary', S: 'Secondary', T: 'Tertiary', Q: 'Quaternary' }
const decoded = header.map((h) => {
  const g = /^([PSTQ])(CONSERVED|SOURCONSV|SAVED)$/.exec(h)
  const words = terms.get(h)
  return g ? `${GROUP[g[1]]} resource: ${words.charAt(0).toLowerCase()}${words.slice(1)} (${h})` : `${words} (${h})`
})
const ID = header.indexOf('ID')
const NUMBER = header.indexOf('AR_NUMBER')

for (const plant of plants) {
  const rows = []
  recc.forEach((r, i) => { if (i > 0 && r[ID] === plant) rows.push({ sheetRow: i + 1, cells: r }) })
  if (!rows.length) throw new Error(`${plant} has no rows on RECC`)
  // RECC's own order (by recommendation number within the assessment), checked rather than assumed.
  if (rows.some((r, i) => i > 0 && Number(r.cells[NUMBER]) <= Number(rows[i - 1].cells[NUMBER]))) throw new Error(`${plant}: RECC's rows are not in recommendation order`)
  const sheet = XLSX.utils.aoa_to_sheet([decoded, ...rows.map((r) => header.map((_, j) => r.cells[j] ?? null))])
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, 'Recommendations')
  // R2: the base plant's files go to their own folder when ITAC_OUT names one; else beside the source, as before.
  const out = path.join(process.env.ITAC_OUT ? path.resolve(process.env.ITAC_OUT) : DIR, `${plant}-recommendations.xlsx`)
  fs.writeFileSync(out, XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }))
  console.log(`wrote ${out}: ${rows.length} recommendations, RECC rows ${rows[0].sheetRow} to ${rows[rows.length - 1].sheetRow}`)
}
