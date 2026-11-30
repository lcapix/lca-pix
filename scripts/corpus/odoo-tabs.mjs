#!/usr/bin/env node
/**
 * The Odoo demo company's six real exports (corpus/erp-odoo/*.csv) saved as the tabs of one workbook, as a plant that
 * keeps its records in Excel would hold them: numbers as numbers, dates as Excel dates. No value is added or changed.
 * Used by the Excel-only plant journey (HP14) and the tab split's tests.
 *
 *   node scripts/corpus/odoo-tabs.mjs   writes ../corpus/erp-odoo/odoo-demo-exports-as-tabs.xlsx
 */
import XLSX from 'xlsx'
import fs from 'node:fs'
import path from 'node:path'

const DIR = path.resolve(process.cwd(), '..', 'corpus', 'erp-odoo')
const FILES = ['bills_of_materials', 'operations', 'work_centers', 'products', 'manufacturing_orders', 'work_center_time_logs']
const book = XLSX.utils.book_new()
for (const f of FILES) {
  const rows = XLSX.read(fs.readFileSync(path.join(DIR, `${f}.csv`), 'utf8'), { type: 'string', raw: true }).Sheets.Sheet1
  const aoa = XLSX.utils.sheet_to_json(rows, { header: 1, raw: true, defval: '' })
  // Each cell as Excel keeps it: a number as a number, an ISO date (with or without its time) as a date, else text.
  const typed = aoa.map((r, i) => r.map((c) => {
    const s = String(c)
    if (i === 0 || s === '') return s
    const d = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}):(\d{2}))?$/.exec(s)
    if (d) return new Date(+d[1], +d[2] - 1, +d[3], +(d[4] ?? 0), +(d[5] ?? 0), +(d[6] ?? 0))
    return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : s
  }))
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(typed, { cellDates: false, dateNF: 'yyyy-mm-dd hh:mm:ss' }), f)
}
const out = path.join(DIR, 'odoo-demo-exports-as-tabs.xlsx')
fs.writeFileSync(out, XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }))
console.log('wrote', out)
