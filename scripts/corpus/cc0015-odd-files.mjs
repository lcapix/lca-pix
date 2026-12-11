#!/usr/bin/env node
/**
 * Odd files (doc 14, R6.14 item 5): the messy versions of CC0015's own files a plant might drop on Records, made from
 * the base plant's files by transformation only. No new data: every variant moves, renames, re-spells, re-units, blanks
 * or drops cells of one parent file (the lb variant divides each kg by 0.45359237, the definition of the pound; the
 * therm variant multiplies each MMBtu by 10, the definition of the therm), and says which file it came from and what
 * changed: in its own title line where the parent has one (after the parent's words, so a SIMULATED file still says so
 * first), in the workbook's properties, in its name, and in its sidecar.
 *
 * Beside each variant, `<variant>.expected.json`: the reading it should give, worked out here from the parent's own cells
 * (never from the app's readers), and the outcome it must have:
 *   - "same": it reads to the parent's totals, to the cent and to the kWh, MMBtu or kg;
 *   - "reason": Records says in plain words what it could not read and why (the words listed), and asks the one question
 *     that settles it; it reads no number wrong and drops no row without saying so.
 *
 *   ANSWERS_CORPUS_DIR=/path/to/corpus node scripts/corpus/cc0015-odd-files.mjs [--out DIR]
 *
 * Reads corpus/base-plant-cc0015/ (never changed) and writes corpus/base-plant-cc0015-odd/ (or --out), its README.md
 * listing every variant. The output is the same on every run: a file already there is written again only if it differs.
 */
import XLSX from 'xlsx'
import Decimal from 'decimal.js'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

const CORPUS = path.resolve(process.env.ANSWERS_CORPUS_DIR ?? path.join(process.cwd(), '..', 'corpus'))
const PLANT = path.join(CORPUS, 'base-plant-cc0015')
const outAt = process.argv.indexOf('--out')
const OUT = outAt > 0 ? path.resolve(process.argv[outAt + 1]) : path.join(CORPUS, 'base-plant-cc0015-odd')
const SCRIPT = 'scripts/corpus/cc0015-odd-files.mjs'
const D = (x) => new Decimal(String(x))
const LB_KG = D('0.45359237')

// ── Reading a parent: each cell as SheetJS keeps it (type, value, number format, shown text) ──────────────────────────

const parents = new Map()
function parent(name) {
  if (!parents.has(name)) {
    const buf = fs.readFileSync(path.join(PLANT, name))
    parents.set(name, { buf, sha256: crypto.createHash('sha256').update(buf).digest('hex'), wb: XLSX.read(buf, { cellNF: true, cellText: true }) })
  }
  return parents.get(name)
}
/** A sheet as rows of cells (null for an empty cell), from A1 to the end of its range. */
function grid(name, sheet) {
  const ws = parent(name).wb.Sheets[sheet]
  const end = XLSX.utils.decode_range(ws['!ref']).e
  const rows = []
  for (let r = 0; r <= end.r; r++) {
    const row = []
    for (let c = 0; c <= end.c; c++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })]
      row.push(cell && !(cell.t === 's' && cell.v === '') ? { t: cell.t, v: cell.v, ...(cell.z ? { z: cell.z } : {}), ...(cell.w != null ? { w: cell.w } : {}) } : null)
    }
    rows.push(row)
  }
  return rows
}
const v = (c) => (c == null ? null : c.v)
const shown = (c) => (c == null ? '' : c.w ?? String(c.v))
const str = (s) => ({ t: 's', v: s, w: s })
const num = (n, z = 'General') => ({ t: 'n', v: Number(n), z, w: String(n) })
const clone = (rows) => rows.map((r) => r.map((c) => (c ? { ...c } : null)))
/** The header row's index: the row whose cells name the columns (the parents' tables start on row 3). */
const headerAt = (rows, first) => rows.findIndex((r) => shown(r[0]) === first)
const col = (rows, h, name) => {
  const i = rows[h].findIndex((c) => shown(c) === name)
  if (i < 0) throw new Error(`no column "${name}"`)
  return i
}
/** A cell the variant changed, as a person would type it: text where it was a number (a thousands separator, a $). */
const asText = (c, s) => (s == null ? null : { t: 's', v: s, w: s })
const money = (x) => `$${D(x).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`
const grouped = (x) => D(x).toFixed().replace(/^(-?\d+)/, (m) => m.replace(/\B(?=(\d{3})+(?!\d))/g, ','))
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** An ISO day as a US writer types it: "Jan 31, 2023". */
const usDay = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}`

// ── Writing a variant ────────────────────────────────────────────────────────────────────────────────────────────────

const FIXED = new Date('2026-12-10T00:00:00Z')
const variants = []
/** The tag a variant carries after its parent's own title words. */
const tagWords = (parentName, what) => `[Odd-file variant for R6.14 item 5, made by ${SCRIPT}: derived from ${parentName} by transformation only (${what}). No new data.]`
function tagTitle(rows, parentName, what) {
  if (!rows[0]?.[0] || rows[0].slice(1).some((c) => c)) return false
  rows[0][0] = str(`${shown(rows[0][0])} ${tagWords(parentName, what)}`)
  return true
}
function sheetOf(rows, merges) {
  const ws = XLSX.utils.aoa_to_sheet(rows.map((r) => r.map((c) => c ?? null)))
  if (merges?.length) ws['!merges'] = merges
  return ws
}
function xlsxBuf(sheets, parentName, what) {
  const wb = XLSX.utils.book_new()
  for (const s of sheets) XLSX.utils.book_append_sheet(wb, sheetOf(s.rows, s.merges), s.name)
  wb.Props = { Title: `Odd-file variant of ${parentName}`, Subject: 'R6.14 item 5: odd files', Comments: tagWords(parentName, what), Author: SCRIPT, CreatedDate: FIXED, ModifiedDate: FIXED }
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx', compression: true })
}
/** A sheet saved as CSV the way Excel saves it: each cell as the sheet shows it, quoted when it holds a comma or a quote. */
function csvBuf(rows) {
  const cell = (c) => { const s = shown(c); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
  return Buffer.from(rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n', 'utf8')
}
function add(file, buf, meta) {
  variants.push({ file, buf, meta: { file, ...meta } })
}

// ── Expected readings, worked out from the parent's cells ────────────────────────────────────────────────────────────

const cents = (x) => D(x).toDecimalPlaces(2).toNumber()
/** Energy in the unit each service is counted in (electricity kWh, natural gas MMBtu): MWh x 1,000, therm x 0.1, by definition. */
const BASE = { kwh: ['kWh', '1'], mwh: ['kWh', '1000'], mmbtu: ['MMBtu', '1'], therm: ['MMBtu', '0.1'], therms: ['MMBtu', '0.1'] }
const SERVICE = (words) => (/electric/i.test(words) ? 'electricity' : /natural gas|\bgas\b/i.test(words) ? 'naturalGas' : null)

/** A log of bills: how many bills, the total, and each service's energy (in its base unit) and dollars. */
function billsExpected(rows, h, c) {
  const out = { lines: 0, amount: D(0), services: {} }
  for (const r of rows.slice(h + 1)) {
    const service = SERVICE(shown(r[c.service]))
    const amount = v(r[c.amount])
    if (!service || amount == null || amount === '') continue
    out.lines++
    out.amount = out.amount.plus(amount)
    const s = (out.services[service] ??= { amount: D(0) })
    s.amount = s.amount.plus(amount)
    const q = v(r[c.quantity])
    if (q != null && q !== '') {
      const [unit, f] = BASE[shown(r[c.unit]).toLowerCase()]
      s[unit] = (s[unit] ?? D(0)).plus(D(q).times(f))
    }
  }
  return {
    kind: 'utility_bill', lines: out.lines, totals: { amount: cents(out.amount) },
    energy: Object.fromEntries(Object.entries(out.services).map(([k, s]) => [k, Object.fromEntries(Object.entries(s).map(([u, x]) => [u, u === 'amount' ? cents(x) : x.toNumber()]))])),
  }
}

// ── 1. The monthly bills: CC0015-bills-monthly-simulated.xlsx › Bills ─────────────────────────────────────────────────

{
  const P = 'CC0015-bills-monthly-simulated.xlsx'
  const base = grid(P, 'Bills')
  const h = headerAt(base, 'Service')
  const C = { service: col(base, h, 'Service'), start: col(base, h, 'Service start'), end: col(base, h, 'Service end'), quantity: col(base, h, 'Quantity'), unit: col(base, h, 'Unit'), energy: col(base, h, 'Energy charges'), other: col(base, h, 'Other charges'), amount: col(base, h, 'Current charges') }
  const same = billsExpected(base, h, C)
  const stem = 'CC0015-bills-monthly-simulated'
  const meta = (variant, what, cases, outcome, extra = {}) => ({ parent: P, parentSha256: parent(P).sha256, sheet: 'Bills', variant, cases, what, outcome, ...extra })

  // a) Columns renamed and reordered, as another utility portal's export names them.
  {
    const names = { Service: 'Utility type', 'Service start': 'From', 'Service end': 'To', Quantity: 'Usage', Unit: 'UOM', 'Energy charges': 'Usage charges', 'Other charges': 'Fees', 'Current charges': 'Total charges' }
    const order = ['Current charges', 'Service end', 'Service start', 'Service', 'Quantity', 'Unit', 'Other charges', 'Energy charges']
    const idx = order.map((n) => col(base, h, n))
    const rows = clone(base).map((r, i) => (i < h ? r.slice(0, idx.length) : idx.map((j) => r[j])))
    rows[h] = rows[h].map((c) => str(names[shown(c)]))
    const what = `columns renamed (${Object.entries(names).map(([a, b]) => `${a} as ${b}`).join(', ')}) and put in another order`
    tagTitle(rows, P, what)
    add(`${stem}--renamed-reordered.xlsx`, xlsxBuf([{ name: 'Bills', rows }], P, what), meta('renamed-reordered', what, ['columns renamed and reordered'], 'same', { reading: same }))
  }
  // b) Electricity in MWh, natural gas in therms.
  {
    const rows = clone(base)
    for (const r of rows.slice(h + 1)) {
      const s = SERVICE(shown(r[C.service]))
      if (s === 'electricity') { r[C.quantity] = num(D(v(r[C.quantity])).div(1000).toNumber()); r[C.unit] = str('MWh') }
      if (s === 'naturalGas') { r[C.quantity] = num(D(v(r[C.quantity])).times(10).toNumber()); r[C.unit] = str('therms') }
    }
    const what = 'electricity written in MWh (each kWh / 1,000) and natural gas in therms (each MMBtu x 10)'
    tagTitle(rows, P, what)
    add(`${stem}--mwh-therms.xlsx`, xlsxBuf([{ name: 'Bills', rows }], P, what), meta('mwh-therms', what, ['kWh written as MWh', 'gas written as therms'], 'same', { reading: same }))
  }
  // c) A missing month: June's electricity bill is not in the log.
  {
    const rows = clone(base)
    const at = rows.findIndex((r, i) => i > h && SERVICE(shown(r[C.service])) === 'electricity' && shown(r[C.start]) === '2023-06-01')
    const [gone] = rows.splice(at, 1)
    const what = `the electricity bill for June 2023 (parent row ${at + 1}: ${shown(gone[C.quantity])} kWh, $${shown(gone[C.amount])}) taken out`
    tagTitle(rows, P, what)
    add(`${stem}--missing-month.xlsx`, xlsxBuf([{ name: 'Bills', rows }], P, what), meta('missing-month', what, ['a missing month'], 'reason', {
      // The 23 bills left, read as the parent reads them: their amount and energy are the parent's less June's electricity.
      reading: billsExpected(rows, h, C),
      reason: { words: ['June 2023', 'electricity'], asked: true, notSaid: 'nothing is read wrong: the eleven other electricity bills and twelve gas bills read as the parent does' },
    }))
  }
  // d) Blank rows between quarters and a total row at the bottom (the three charge columns summed, as a SUM would).
  {
    const body = clone(base).slice(h + 1)
    const rows = clone(base).slice(0, h + 1)
    body.forEach((r, i) => { rows.push(r); if (i % 3 === 2) rows.push(r.map(() => null)) })
    const sum = (j) => body.reduce((a, r) => (v(r[j]) == null || v(r[j]) === '' ? a : a.plus(v(r[j]))), D(0))
    const total = base[h].map(() => null)
    total[C.service] = str('Total')
    for (const j of [C.energy, C.other, C.amount]) total[j] = num(sum(j).toDecimalPlaces(2).toNumber())
    rows.push(total)
    const what = 'a blank row after every three bills, and a Total row at the bottom summing the energy, other and current charges'
    tagTitle(rows, P, what)
    add(`${stem}--blank-rows-total.xlsx`, xlsxBuf([{ name: 'Bills', rows }], P, what), meta('blank-rows-total', what, ['blank rows', 'a total row'], 'same', { reading: same, totalRow: { amount: cents(sum(C.amount)) } }))
  }
  // e) Saved as CSV.
  {
    const rows = clone(base)
    const what = 'saved as CSV (each cell as the sheet shows it)'
    tagTitle(rows, P, what)
    add(`${stem}.csv`, csvBuf(rows), meta('csv', what, ['CSV in place of xlsx'], 'same', { reading: same }))
  }
  // f) An extra header row above the column names, and the title cell merged across the table.
  {
    const rows = clone(base)
    const group = base[h].map(() => null)
    group[C.start] = str('Service period'); group[C.quantity] = str('Usage'); group[C.energy] = str('Charges ($)')
    rows.splice(h, 0, group)
    const width = base[h].length
    const merges = [{ s: { r: 0, c: 0 }, e: { r: 0, c: width - 1 } }, { s: { r: h, c: C.start }, e: { r: h, c: C.end } }, { s: { r: h, c: C.quantity }, e: { r: h, c: C.unit } }, { s: { r: h, c: C.energy }, e: { r: h, c: C.amount } }]
    const what = 'an extra header row above the column names (Service period, Usage, Charges ($), each merged over its columns), and the title cell merged across the table'
    tagTitle(rows, P, what)
    add(`${stem}--extra-header-merged-title.xlsx`, xlsxBuf([{ name: 'Bills', rows, merges }], P, what), meta('extra-header-merged-title', what, ['an extra header row', 'a merged title cell'], 'same', { reading: same }))
  }
  // g) Dates written as text, as a person types them ("Jan 31, 2023").
  {
    const rows = clone(base)
    for (const r of rows.slice(h + 1)) for (const j of [C.start, C.end]) if (r[j]) r[j] = str(usDay(shown(r[j])))
    const what = 'the service start and end dates written as text, as "Jan 31, 2023"'
    tagTitle(rows, P, what)
    add(`${stem}--text-dates.xlsx`, xlsxBuf([{ name: 'Bills', rows }], P, what), meta('text-dates', what, ['a date written as text'], 'same', { reading: same }))
  }
  // h) Thousands separators and dollar signs, typed into the cells as text.
  {
    const rows = clone(base)
    for (const r of rows.slice(h + 1)) {
      if (v(r[C.quantity]) != null) r[C.quantity] = asText(r[C.quantity], grouped(v(r[C.quantity])))
      for (const j of [C.energy, C.other, C.amount]) if (v(r[j]) != null && v(r[j]) !== '') r[j] = asText(r[j], money(v(r[j])))
    }
    const what = 'quantities typed with thousands separators ("137,615") and charges with a dollar sign ("$10,276.93"), as text'
    tagTitle(rows, P, what)
    add(`${stem}--currency-thousands.xlsx`, xlsxBuf([{ name: 'Bills', rows }], P, what), meta('currency-thousands', what, ['thousands separators and currency signs'], 'same', { reading: same }))
  }
}

// ── 2. The energy record: CC0015-energy-records.xlsx › Energy (a year's statement, one row a stream) ─────────────────

{
  const P = 'CC0015-energy-records.xlsx'
  const base = grid(P, 'Energy')
  const h = headerAt(base, 'ITAC code')
  const C = { code: col(base, h, 'ITAC code'), service: col(base, h, 'Stream'), quantity: col(base, h, 'Usage'), unit: col(base, h, 'Unit'), amount: col(base, h, 'Cost ($)') }
  const same = billsExpected(base, h, C)
  const stem = 'CC0015-energy-records'
  const meta = (variant, what, cases, outcome, extra = {}) => ({ parent: P, parentSha256: parent(P).sha256, sheet: 'Energy', variant, cases, what, outcome, ...extra })
  {
    const rows = clone(base)
    for (const r of rows.slice(h + 1)) {
      if (shown(r[C.code]) === 'EC') { r[C.quantity] = num(D(v(r[C.quantity])).div(1000).toNumber()); r[C.unit] = str('MWh'); r[C.service] = str(shown(r[C.service]).replace('(kWh)', '(MWh)')) }
      if (shown(r[C.code]) === 'E2') { r[C.quantity] = num(D(v(r[C.quantity])).times(10).toNumber()); r[C.unit] = str('therms'); r[C.service] = str(shown(r[C.service]).replace('(MMBtu)', '(therms)')) }
    }
    const what = 'electricity written in MWh (kWh / 1,000) and natural gas in therms (MMBtu x 10), the stream names saying so'
    tagTitle(rows, P, what)
    add(`${stem}--mwh-therms.xlsx`, xlsxBuf([{ name: 'Energy', rows }], P, what), meta('mwh-therms', what, ['kWh written as MWh', 'gas written as therms'], 'same', { reading: same }))
  }
  {
    const rows = clone(base)
    const what = 'saved as CSV (each cell as the sheet shows it)'
    tagTitle(rows, P, what)
    add(`${stem}.csv`, csvBuf(rows), meta('csv', what, ['CSV in place of xlsx'], 'same', { reading: same }))
  }
}

// ── 3. The production log: CC0015-production-simulated.xlsx › Production ─────────────────────────────────────────────

{
  const P = 'CC0015-production-simulated.xlsx'
  const base = grid(P, 'Production')
  const h = headerAt(base, 'Product')
  const C = { product: col(base, h, 'Product'), year: col(base, h, 'Fiscal year'), quantity: col(base, h, 'Production level'), unit: col(base, h, 'Units') }
  const body = base.slice(h + 1).filter((r) => shown(r[C.product]))
  const same = { kind: 'production_log', lines: body.length, totals: { units: body.reduce((a, r) => a + v(r[C.quantity]), 0) }, products: Object.fromEntries(body.map((r) => [shown(r[C.product]), v(r[C.quantity])])) }
  const stem = 'CC0015-production-simulated'
  const meta = (variant, what, cases, outcome, extra = {}) => ({ parent: P, parentSha256: parent(P).sha256, sheet: 'Production', variant, cases, what, outcome, ...extra })
  {
    const rows = clone(base).slice(0, h + 1)
    for (const r of clone(base).slice(h + 1)) { rows.push(r); rows.push(r.map(() => null)) }
    const total = base[h].map(() => null)
    total[C.product] = str('Total'); total[C.quantity] = num(same.totals.units); total[C.unit] = str('pieces')
    rows.push(total)
    const what = 'a blank row after each product, and a Total row at the bottom (the production level summed)'
    tagTitle(rows, P, what)
    add(`${stem}--blank-rows-total.xlsx`, xlsxBuf([{ name: 'Production', rows }], P, what), meta('blank-rows-total', what, ['blank rows', 'a total row'], 'same', { reading: same, totalRow: { units: same.totals.units } }))
  }
  {
    const names = { Product: 'Item', 'Fiscal year': 'FY', 'Production level': 'Qty', Units: 'UOM' }
    const order = ['Fiscal year', 'Product', 'Units', 'Production level'].map((n) => col(base, h, n))
    const rows = clone(base).map((r, i) => (i < h ? r.slice(0, order.length) : order.map((j) => r[j])))
    rows[h] = rows[h].map((c) => str(names[shown(c)]))
    const what = `columns renamed (${Object.entries(names).map(([a, b]) => `${a} as ${b}`).join(', ')}) and put in another order`
    tagTitle(rows, P, what)
    add(`${stem}--renamed-reordered.xlsx`, xlsxBuf([{ name: 'Production', rows }], P, what), meta('renamed-reordered', what, ['columns renamed and reordered'], 'same', { reading: same }))
  }
  {
    const rows = clone(base)
    const what = 'saved as CSV (each cell as the sheet shows it)'
    tagTitle(rows, P, what)
    add(`${stem}.csv`, csvBuf(rows), meta('csv', what, ['CSV in place of xlsx'], 'same', { reading: same }))
  }
}

// ── 4. Routing and parts: CC0015-routing-parts-simulated.xlsx › Routing, Parts ───────────────────────────────────────

{
  const P = 'CC0015-routing-parts-simulated.xlsx'
  const routing = grid(P, 'Routing'), parts = grid(P, 'Parts')
  const hr = headerAt(routing, 'Product'), hp = headerAt(parts, 'Product')
  const R = { product: col(routing, hr, 'Product'), step: col(routing, hr, 'Step'), op: col(routing, hr, 'Operation'), wc: col(routing, hr, 'Work centre'), min: col(routing, hr, 'Minutes per piece') }
  const Q = { product: col(parts, hp, 'Product'), part: col(parts, hp, 'Part'), qty: col(parts, hp, 'Quantity per piece'), unit: col(parts, hp, 'Unit'), at: col(parts, hp, 'Used at') }
  const routingExpected = (rows, h) => {
    const body = rows.slice(h + 1).filter((r) => shown(r[R.product]))
    return { kind: 'routing', lines: body.length, totals: { minutes: body.reduce((a, r) => a + v(r[R.min]), 0) }, steps: body.map((r) => [shown(r[R.product]), v(r[R.step]), shown(r[R.op]), shown(r[R.wc]), v(r[R.min])]) }
  }
  const partsExpected = (rows, h) => {
    const body = rows.slice(h + 1).filter((r) => shown(r[Q.product]))
    return { kind: 'bom', lines: body.length, kgPerPiece: body.map((r) => [shown(r[Q.product]), shown(r[Q.part]), v(r[Q.qty]), shown(r[Q.at])]) }
  }
  const same = { tabs: { Routing: routingExpected(routing, hr), Parts: partsExpected(parts, hp) } }
  const stem = 'CC0015-routing-parts-simulated'
  const meta = (variant, what, cases, outcome, extra = {}) => ({ parent: P, parentSha256: parent(P).sha256, sheet: 'Routing, Parts', variant, cases, what, outcome, ...extra })
  {
    const rn = { Product: 'Finished good', Step: 'Seq', Operation: 'Operation name', 'Work centre': 'Work center', 'Minutes per piece': 'Cycle time (min)' }
    const ro = ['Step', 'Operation', 'Product', 'Minutes per piece', 'Work centre'].map((n) => col(routing, hr, n))
    const pn = { Product: 'Finished good', Part: 'Component', 'Quantity per piece': 'Qty per unit', Unit: 'UOM', 'Used at': 'Consumed at' }
    const po = ['Part', 'Product', 'Used at', 'Quantity per piece', 'Unit'].map((n) => col(parts, hp, n))
    const r1 = clone(routing).map((r, i) => (i < hr ? r.slice(0, ro.length) : ro.map((j) => r[j])))
    r1[hr] = r1[hr].map((c) => str(rn[shown(c)]))
    const p1 = clone(parts).map((r, i) => (i < hp ? r.slice(0, po.length) : po.map((j) => r[j])))
    p1[hp] = p1[hp].map((c) => str(pn[shown(c)]))
    const what = `columns renamed (Routing: ${Object.entries(rn).map(([a, b]) => `${a} as ${b}`).join(', ')}; Parts: ${Object.entries(pn).map(([a, b]) => `${a} as ${b}`).join(', ')}) and put in another order`
    tagTitle(r1, P, what); tagTitle(p1, P, what)
    add(`${stem}--renamed-reordered.xlsx`, xlsxBuf([{ name: 'Routing', rows: r1 }, { name: 'Parts', rows: p1 }], P, what), meta('renamed-reordered', what, ['columns renamed and reordered'], 'same', { reading: same }))
  }
  {
    const p1 = clone(parts)
    for (const r of p1.slice(hp + 1)) if (shown(r[Q.unit]) === 'kg') { r[Q.qty] = num(D(v(r[Q.qty])).div(LB_KG).toDecimalPlaces(6).toNumber()); r[Q.unit] = str('lb') }
    const r1 = clone(routing)
    const what = 'each part\'s quantity written in lb (kg / 0.45359237, to 6 decimals) on the Parts tab'
    tagTitle(r1, P, what); tagTitle(p1, P, what)
    add(`${stem}--lb.xlsx`, xlsxBuf([{ name: 'Routing', rows: r1 }, { name: 'Parts', rows: p1 }], P, what), meta('lb', what, ['kg written as lb'], 'same', { reading: same, tolerance: 'per piece to 0.000001 kg; a year of production (the production log) to the kg' }))
  }
  {
    const r1 = clone(routing).filter((r, i) => i <= hr || shown(r[R.product]) !== 'Aerospace filtration, product 2')
    const p1 = clone(parts)
    const what = 'the Routing tab\'s two steps for Aerospace filtration, product 2 taken out (its parts stay on the Parts tab)'
    tagTitle(r1, P, what); tagTitle(p1, P, what)
    add(`${stem}--no-routing.xlsx`, xlsxBuf([{ name: 'Routing', rows: r1 }, { name: 'Parts', rows: p1 }], P, what), meta('no-routing', what, ['a product with no routing'], 'reason', {
      reading: { tabs: { Routing: routingExpected(r1, hr), Parts: same.tabs.Parts } },
      reason: { words: ['Aerospace filtration, product 2', 'no routing'], asked: true, notSaid: 'nothing is read wrong: product 1\'s steps and both products\' parts read as the parent does' },
    }))
  }
  {
    const r1 = clone(routing), p1 = clone(parts)
    const what = 'each tab saved as its own CSV (each cell as the sheet shows it)'
    tagTitle(r1, P, what); tagTitle(p1, P, what)
    add(`${stem}--Routing.csv`, csvBuf(r1), meta('csv', what, ['CSV in place of xlsx'], 'same', { sheet: 'Routing', reading: same.tabs.Routing }))
    add(`${stem}--Parts.csv`, csvBuf(p1), meta('csv', what, ['CSV in place of xlsx'], 'same', { sheet: 'Parts', reading: same.tabs.Parts }))
  }
}

// ── 5. Payroll by department: CC0015-payroll-simulated.xlsx ──────────────────────────────────────────────────────────

{
  const P = 'CC0015-payroll-simulated.xlsx'
  const S = 'Payroll by department'
  const base = grid(P, S)
  const h = headerAt(base, 'Department')
  const C = { dept: col(base, h, 'Department'), emp: col(base, h, 'Employees'), hours: col(base, h, 'Hours paid'), wages: col(base, h, 'Gross wages'), ben: col(base, h, 'Benefits and payroll taxes') }
  const body = base.slice(h + 1).filter((r) => shown(r[C.dept]) && !/^total/i.test(shown(r[C.dept])))
  const sum = (j) => body.reduce((a, r) => (v(r[j]) == null ? a : a.plus(v(r[j]))), D(0))
  const same = { kind: 'payroll_summary', lines: body.length, totals: { wages: cents(sum(C.wages)), benefits: cents(sum(C.ben)), amount: cents(sum(C.wages).plus(sum(C.ben))), hours: sum(C.hours).toNumber() } }
  const stem = 'CC0015-payroll-simulated'
  const meta = (variant, what, cases, outcome, extra = {}) => ({ parent: P, parentSha256: parent(P).sha256, sheet: S, variant, cases, what, outcome, ...extra })
  {
    const rows = clone(base)
    for (const r of rows.slice(h + 1)) {
      for (const j of [C.emp, C.hours]) if (v(r[j]) != null) r[j] = asText(r[j], grouped(v(r[j])))
      for (const j of [C.wages, C.ben]) if (v(r[j]) != null) r[j] = asText(r[j], money(v(r[j])))
    }
    const what = 'hours typed with thousands separators and wages and benefits with a dollar sign ("$1,746,333.61"), as text'
    tagTitle(rows, P, what)
    add(`${stem}--currency-thousands.xlsx`, xlsxBuf([{ name: S, rows }], P, what), meta('currency-thousands', what, ['thousands separators and currency signs'], 'same', { reading: same }))
  }
  {
    const names = { Department: 'Cost center', Employees: 'Headcount', 'Hours paid': 'Hours worked', 'Gross wages': 'Gross pay', 'Benefits and payroll taxes': 'Labor burden' }
    const order = ['Department', 'Gross wages', 'Benefits and payroll taxes', 'Hours paid', 'Employees'].map((n) => col(base, h, n))
    const rows = clone(base).map((r, i) => (i < h ? r.slice(0, order.length) : order.map((j) => r[j])))
    rows[h] = rows[h].map((c) => str(names[shown(c)]))
    const what = `columns renamed (${Object.entries(names).map(([a, b]) => `${a} as ${b}`).join(', ')}) and put in another order`
    tagTitle(rows, P, what)
    add(`${stem}--renamed-reordered.xlsx`, xlsxBuf([{ name: S, rows }], P, what), meta('renamed-reordered', what, ['columns renamed and reordered'], 'same', { reading: same }))
  }
  {
    const rows = clone(base)
    const what = 'saved as CSV (each cell as the sheet shows it)'
    tagTitle(rows, P, what)
    add(`${stem}.csv`, csvBuf(rows), meta('csv', what, ['CSV in place of xlsx'], 'same', { reading: same }))
  }
}

// ── 6. The profit and loss: CC0015-profit-and-loss-simulated.xlsx ────────────────────────────────────────────────────

{
  const P = 'CC0015-profit-and-loss-simulated.xlsx'
  const S = 'Profit and loss'
  const base = grid(P, S)
  const h = headerAt(base, 'Account')
  const C = { acct: col(base, h, 'Account'), name: col(base, h, 'Account name'), type: col(base, h, 'Type'), amount: col(base, h, 'Amount') }
  const body = base.slice(h + 1).filter((r) => shown(r[C.acct]))
  const same = { kind: 'spend_by_account', lines: body.length, totals: { amount: cents(body.reduce((a, r) => a.plus(v(r[C.amount])), D(0))) }, accounts: Object.fromEntries(body.map((r) => [shown(r[C.acct]), cents(v(r[C.amount]))])) }
  const stem = 'CC0015-profit-and-loss-simulated'
  const meta = (variant, what, cases, outcome, extra = {}) => ({ parent: P, parentSha256: parent(P).sha256, sheet: S, variant, cases, what, outcome, ...extra })
  {
    const rows = clone(base)
    for (const r of rows.slice(h + 1)) if (v(r[C.amount]) != null) r[C.amount] = asText(r[C.amount], money(v(r[C.amount])))
    const what = 'amounts typed with a dollar sign and thousands separators ("$38,000,000.00"), as text'
    tagTitle(rows, P, what)
    add(`${stem}--currency-thousands.xlsx`, xlsxBuf([{ name: S, rows }], P, what), meta('currency-thousands', what, ['thousands separators and currency signs'], 'same', { reading: same }))
  }
  {
    // A blank row and a heading row (the type's name, alone) before each group of accounts of one type.
    const rows = clone(base).slice(0, h + 1)
    let last = null
    for (const r of clone(base).slice(h + 1)) {
      const type = shown(r[C.type])
      if (type && type !== last) { rows.push(r.map(() => null)); const t = r.map(() => null); t[C.acct] = str(type); rows.push(t); last = type }
      if (!type) rows.push(r.map(() => null))
      rows.push(r)
    }
    const what = 'a blank row and a heading row (Income, Cost of goods sold, Expense) before each group of accounts, and a blank row before the Total costs row'
    tagTitle(rows, P, what)
    add(`${stem}--blank-rows-headings.xlsx`, xlsxBuf([{ name: S, rows }], P, what), meta('blank-rows-headings', what, ['blank rows', 'a total row'], 'same', { reading: same }))
  }
  {
    const rows = clone(base)
    const what = 'saved as CSV (each cell as the sheet shows it)'
    tagTitle(rows, P, what)
    add(`${stem}.csv`, csvBuf(rows), meta('csv', what, ['CSV in place of xlsx'], 'same', { reading: same }))
  }
}

// ── 7. The fixed-asset list: CC0015-asset-list-simulated.xlsx › Asset list ───────────────────────────────────────────

{
  const P = 'CC0015-asset-list-simulated.xlsx'
  const S = 'Asset list'
  const base = grid(P, S)
  const h = headerAt(base, 'Description of property')
  const C = { desc: col(base, h, 'Description of property'), placed: col(base, h, 'Date placed in service'), basis: col(base, h, 'Cost or other basis'), dep: col(base, h, 'Depreciation deduction'), kw: col(base, h, 'Rated power (kW)'), lf: col(base, h, 'Load factor'), share: col(base, h, "Share of its place's hours") }
  const body = base.slice(h + 1).filter((r) => shown(r[C.desc]) && !/^total/i.test(shown(r[C.desc])))
  const sum = (j) => body.reduce((a, r) => (v(r[j]) == null ? a : a.plus(v(r[j]))), D(0))
  const same = { kind: 'asset_list', lines: body.length, totals: { depreciation: cents(sum(C.dep)), basis: cents(sum(C.basis)) }, placed: Object.fromEntries(body.map((r) => [shown(r[C.desc]), shown(r[C.placed])])) }
  const stem = 'CC0015-asset-list-simulated'
  const meta = (variant, what, cases, outcome, extra = {}) => ({ parent: P, parentSha256: parent(P).sha256, sheet: S, variant, cases, what, outcome, ...extra })
  const UMC3 = 'UMC-3 Haas UMC-750 5-axis machining centre'
  {
    const rows = clone(base)
    const r = rows.find((x) => shown(x[C.desc]) === UMC3)
    const was = shown(r[C.share])
    r[C.share] = null
    const what = `UMC-3's share of its place's hours left blank (the parent gives ${was}); its rated power and load factor stay`
    tagTitle(rows, P, what)
    add(`${stem}--machine-no-hours.xlsx`, xlsxBuf([{ name: S, rows }], P, what), meta('machine-no-hours', what, ['a machine with no hours'], 'reason', {
      reading: same,
      reason: { words: ['UMC-3', 'share of', 'hours'], asked: true, notSaid: 'every asset and its depreciation read as the parent does; only UMC-3\'s energy an hour cannot be worked out' },
    }))
  }
  {
    const rows = clone(base)
    const r = rows.find((x) => shown(x[C.desc]) === UMC3)
    const was = shown(r[C.basis])
    r[C.basis] = null
    // The Total row is a SUM in a person's sheet: it no longer counts the blanked cost.
    const t = rows.find((x) => /^total/i.test(shown(x[C.desc])))
    t[C.basis] = num(D(v(t[C.basis])).minus(v(base.find((x) => shown(x[C.desc]) === UMC3)[C.basis])).toNumber(), '#,##0.00')
    const what = `UMC-3's cost or other basis left blank (the parent gives ${was}), and the Total row's basis summed without it`
    tagTitle(rows, P, what)
    add(`${stem}--no-cost.xlsx`, xlsxBuf([{ name: S, rows }], P, what), meta('no-cost', what, ['a machine with no price'], 'reason', {
      reading: { kind: 'asset_list', lines: same.lines, totals: { depreciation: same.totals.depreciation, basis: cents(D(same.totals.basis).minus(was.replace(/,/g, ''))) } },
      reason: { words: ['UMC-3', 'cost'], asked: true, notSaid: 'UMC-3 stays a line with its depreciation as stated; its schedule cannot be checked without its cost' },
    }))
  }
  {
    const rows = clone(base)
    for (const r of rows.slice(h + 1)) if (r[C.placed] && /^\d{4}-\d{2}-\d{2}$/.test(shown(r[C.placed]))) r[C.placed] = str(usDay(shown(r[C.placed])))
    const what = 'each date placed in service written as text, as "Jul 1, 2023"'
    tagTitle(rows, P, what)
    add(`${stem}--text-dates.xlsx`, xlsxBuf([{ name: S, rows }], P, what), meta('text-dates', what, ['a date written as text'], 'same', { reading: same }))
  }
  {
    const rows = clone(base)
    const what = 'the Asset list tab saved as CSV (each cell as the sheet shows it; the Sources tab is not in a CSV)'
    tagTitle(rows, P, what)
    add(`${stem}.csv`, csvBuf(rows), meta('csv', what, ['CSV in place of xlsx'], 'same', { reading: same }))
  }
}

// ── 8. The purchases ledger: CC0015-purchases-2023-simulated.xlsx › Purchases (read by the purchases region) ─────────

{
  const P = 'CC0015-purchases-2023-simulated.xlsx'
  const S = 'Purchases'
  const base = grid(P, S)
  const h = headerAt(base, 'Date')
  const C = { item: col(base, h, 'Item'), vendor: col(base, h, 'Vendor'), qty: col(base, h, 'Quantity'), unit: col(base, h, 'Unit'), rate: col(base, h, 'Rate'), amount: col(base, h, 'Amount'), acct: col(base, h, 'Account') }
  const body = base.slice(h + 1).filter((r) => v(r[C.amount]) != null && shown(r[C.vendor]) !== 'Total')
  const total = body.reduce((a, r) => a.plus(v(r[C.amount])), D(0))
  const same = { kind: 'purchases', lines: body.length, totals: { amount: cents(total) } }
  const stem = 'CC0015-purchases-2023-simulated'
  const meta = (variant, what, cases, outcome, extra = {}) => ({ parent: P, parentSha256: parent(P).sha256, sheet: S, variant, cases, what, outcome, region: 'purchases (the purchase-prices session reads and fixes it)', ...extra })
  {
    const rows = clone(base)
    const what = 'saved as CSV (each cell as the sheet shows it)'
    tagTitle(rows, P, what)
    add(`${stem}.csv`, csvBuf(rows), meta('csv', what, ['CSV in place of xlsx'], 'same', { reading: same }))
  }
  {
    const rows = clone(base)
    const at = rows.findIndex((r, i) => i > h && shown(r[C.item]) === 'Corrugated box' && /^2023-06/.test(shown(r[0])))
    const r = rows[at]
    const was = { rate: v(r[C.rate]), amount: v(r[C.amount]) }
    r[C.rate] = null; r[C.amount] = null
    const t = rows.find((x) => shown(x[C.vendor]) === 'Total')
    t[C.amount] = num(D(v(t[C.amount])).minus(was.amount).toNumber(), '#,##0.00')
    const what = `the June 2023 Corrugated box line (row ${at + 1}) left with its quantity and no rate or amount (the parent gives ${was.rate} a kg, ${was.amount}), and the Total row summed without it`
    tagTitle(rows, P, what)
    add(`${stem}--part-no-price.xlsx`, xlsxBuf([{ name: S, rows }], P, what), meta('part-no-price', what, ['a part with no price'], 'reason', {
      reading: { kind: 'purchases', lines: same.lines, totals: { amount: cents(total.minus(was.amount)) } },
      reason: { words: [`row ${at + 1}`, 'Corrugated box', 'no amount'], asked: true, notSaid: 'the line is kept and named, never dropped; the other lines read as the parent does' },
    }))
  }
}

// ── 9. An assessment's recommendations: CC0015-recommendations.xlsx (no title line: tagged by its name and sidecar) ──

{
  const P = 'CC0015-recommendations.xlsx'
  const S = 'Recommendations'
  const base = grid(P, S)
  const h = 0
  const idOf = (code) => base[h].findIndex((c) => new RegExp(`\\(${code}\\)$`).test(shown(c)))
  const C = { ref: idOf('SUPERID'), cost: idOf('IMPCOST'), saved: idOf('PSAVED') }
  const body = base.slice(1).filter((r) => shown(r[C.ref]))
  const same = { kind: 'recommendations', lines: body.length, totals: { cost: cents(body.reduce((a, r) => a.plus(v(r[C.cost])), D(0))) } }
  const what = 'saved as CSV (each cell as the sheet shows it)'
  add('CC0015-recommendations.csv', csvBuf(clone(base)), { parent: P, parentSha256: parent(P).sha256, sheet: S, variant: 'csv', cases: ['CSV in place of xlsx'], what, outcome: 'same', reading: same, tag: 'the parent has no title line: tagged by this sidecar and the README only' })
}

// ── Write ────────────────────────────────────────────────────────────────────────────────────────────────────────────

fs.mkdirSync(OUT, { recursive: true })
let wrote = 0, kept = 0
const put = (name, buf) => {
  const at = path.join(OUT, name)
  if (fs.existsSync(at) && fs.readFileSync(at).equals(buf)) { kept++; return }
  fs.writeFileSync(at, buf); wrote++
}
for (const x of variants) {
  put(x.file, x.buf)
  put(`${x.file}.expected.json`, Buffer.from(JSON.stringify({ ...x.meta, sha256: crypto.createHash('sha256').update(x.buf).digest('hex'), madeBy: SCRIPT }, null, 2) + '\n'))
}
const cases = [...new Set(variants.flatMap((x) => x.meta.cases))]
const readme = [
  '# CC0015 odd files (R6.14 item 5)',
  '',
  `Made by \`${SCRIPT}\` from \`corpus/base-plant-cc0015/\`, by transformation only: no new data. Each variant names its parent`,
  'file and what changed in its sidecar (`<file>.expected.json`), in its workbook properties, and in its title line (after the',
  "parent's own words, so a file the parent tags SIMULATED still says so first). The parents are SIMULATED (doc 14 D1) except",
  'the energy record and the recommendations, which are DOE ITAC CC0015 as the record gives it.',
  '',
  'Outcome "same": reads to the parent\'s totals (to the cent, kWh, MMBtu or kg). Outcome "reason": Records says plainly what it',
  'could not read and why, asks the one question that settles it, reads no number wrong and drops no row without saying so.',
  '',
  '| Variant | Parent | What changed | Case | Outcome |',
  '|---|---|---|---|---|',
  ...variants.map((x) => `| ${x.file} | ${x.meta.parent}${x.meta.sheet ? ` › ${x.meta.sheet}` : ''} | ${x.meta.what} | ${x.meta.cases.join('; ')} | ${x.meta.outcome} |`),
  '',
  `Cases covered: ${cases.join('; ')}.`,
  '',
  'Not made: the PDFs (water bills, hauler invoices) and the e-Manifest JSON, whose odd forms are not tables; the e-Manifest',
  "already gives its own units (gallons, with pounds and kilograms in EPA's Table II).",
  '',
].join('\n')
put('README.md', Buffer.from(readme))
console.log(`${variants.length} variants in ${OUT}: ${wrote} files written, ${kept} unchanged. Cases: ${cases.join('; ')}`)
