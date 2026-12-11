// P5's odd-files part (doc 14 R6.14 item 5; doc 17 P5): the base plant's own files made messy by transformation only
// (corpus/base-plant-cc0015-odd, 31 variants by scripts/corpus/cc0015-odd-files.mjs), each with the reading its parent
// gives beside it (<file>.expected.json, worked from the parent's cells). All dropped on Records of one empty company by
// its drop zone; each file's (or tab's) columns confirmed as proposed, as a person does; then what Records shows against
// the expected reading:
//   same:   the kind, the lines read, each total as the pane shows it;
//   reason: the same, and the pane says plainly what it could not read, in the agreed words, and asks.
// The bills' energy after posting (MWh and therms turned into kWh and MMBtu) and the parts' lb turned into kg are the
// API journey's (tests/journeys/odd-files.test.ts); this check reads what Records shows before anything is posted.
import fs from 'node:fs'
import path from 'node:path'
import { CORPUS, dropFiles, go, newCred, openFile, saveSite, settle, signUp, words } from '../lib/browser.mjs'
import { sameAtShown } from '../lib/figures.mjs'
import { recordsRows, statement } from './p5.mjs'
import { tablesWith } from '../lib/screen.mjs'

const DIR = path.join(CORPUS, 'base-plant-cc0015-odd')
const KIND = { bom: 'bill of materials', routing: 'operations (routing)', utility_bill: 'utility bill', spend_by_account: 'spend by account', payroll_summary: 'payroll by department', asset_list: 'fixed-asset list', purchases: 'purchases ledger', production_log: 'production log', recommendations: 'recommendations' }
const FORBIDDEN = [/epd-heldout/, /WV0699/i, /CC0028/i]

/** Each variant's expected reading, by file or by tab. */
export function oddVariants() {
  return fs.readdirSync(DIR).filter((f) => f.endsWith('.expected.json')).sort().map((f) => {
    const e = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'))
    if (FORBIDDEN.some((re) => re.test(e.file))) throw new Error(`${e.file} is never opened`)
    const parts = e.reading.tabs
      ? Object.entries(e.reading.tabs).map(([tab, want]) => ({ tab, want }))
      : [{ tab: e.sheet, want: e.reading }]
    return { ...e, parts, abs: path.join(DIR, e.file) }
  })
}

export async function oddFiles({ page, r }) {
  const variants = oddVariants()
  const tag = `PROMISE_ODD_${Date.now().toString(36).toUpperCase()}`
  await signUp(page, { name: `${tag} check`, company: `${tag} company` }, newCred(tag))
  await saveSite(page, { name: 'ITAC CC0015 (odd files)', state: 'North Carolina', region: 'SRVC' })
  r.log(`odd files: a new company signed up, its site saved; ${variants.length} variants to drop`)
  r.check('the odd variants are all here', variants.length === 31, { screen: `${variants.length} files`, hand: 31 })
  await dropFiles(page, variants.map((v) => v.abs))
  r.log(`odd files: ${variants.length} dropped on Records by its drop zone`)

  let rows = await recordsRows(page)
  for (const v of variants) {
    // Every read file (or tab) of this variant confirmed as proposed, then the one named read again: a question across
    // a workbook's tabs is asked once all of them are confirmed.
    const mine = rows.filter((x) => x.name === v.file || x.name.startsWith(`${v.file} › `)).filter((x) => x.none !== 'read as its tabs, below')
    for (const x of mine) await statement(page, x.name, null).catch(() => null)
    rows = await recordsRows(page)
    let reasoned = false
    for (const { tab, want } of v.parts) {
      const name = rows.some((x) => x.name === `${v.file} › ${tab}.csv`) ? `${v.file} › ${tab}.csv` : v.file
      const row = rows.find((x) => x.name === name)
      const label = `${v.variant}${v.parts.length > 1 ? `, ${tab}` : ''}`
      if (!row) { r.check(`${label}: Records lists it`, false, { screen: `rows: ${rows.filter((x) => x.name.startsWith(v.file)).map((x) => x.name).join(', ') || 'none'}`, hand: name }); continue }
      r.check(`${label}: read as ${KIND[want.kind] ?? want.kind}`, row.kind === (KIND[want.kind] ?? want.kind), { screen: row.file, hand: KIND[want.kind] ?? want.kind })
      r.check(`${label}: ${want.lines} lines read, as its parent gives`, row.n === want.lines, { screen: row.n, hand: want.lines })
      const pane = await openFile(page, name)
      // A log's reading sits in its fold "The bills as read, row by row": opened by its summary, as a person opens it.
      const fold = pane.locator('details:not([open]) > summary', { hasText: 'The bills as read, row by row' })
      if (await fold.count()) { await fold.first().click(); await settle(page, 300) }
      const said = words(await pane.innerText())
      const asked = (await pane.getByRole('button', { name: 'Save answers' }).count()) > 0
      const totals = (await tablesWith(page, 'Total', 'Read', 'Where'))[0] ?? null
      const wantTotals = Object.entries(want.totals ?? {})
      if (wantTotals.length && !totals && asked) r.log(`${label}: its totals are not on the pane while its question is open (Records shows the reading once nothing is asked); the API journey compares them`)
      else for (const [k, value] of wantTotals) {
        const row = totals?.find((x) => sameAtShown(String(x.Read).replace(/[$,\s]/g, '').replace(/[a-zA-Z]+$/, '') || null, String(value)))
        r.check(`${label}: ${k} ${value}, as its parent gives`, !!row, { screen: row ? `${row.Total} ${row.Read}` : totals ? totals.map((x) => `${x.Total} ${x.Read}`).join('; ') : 'no Total table on the pane', hand: value })
      }
      // The reason is judged on the file, or on the tab of a workbook that asks (the others read as their parent).
      if (v.outcome === 'reason' && (v.parts.length === 1 || asked)) {
        reasoned = true
        const missing = v.reason.words.filter((wd) => !said.toLowerCase().includes(wd.toLowerCase()))
        r.check(`${label}: says plainly what it could not read, in the agreed words`, !missing.length, { screen: said.slice(0, 300), hand: v.reason.words.join(' | '), detail: missing.length ? `missing: ${missing.join(', ')}` : undefined })
        if (v.reason.asked) r.check(`${label}: asks the question that settles it`, (await pane.getByRole('button', { name: 'Save answers' }).count()) > 0, { screen: said.slice(0, 200) })
      }
    }
    if (v.variant === 'part-no-price') {
      // The parent's message: "Row 118, Corrugated box, 836 kg, has no amount...". The row and its kg from the file itself.
      const X = (await import('xlsx')).default
      const book = X.read(fs.readFileSync(v.abs))
      const cells = X.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1, defval: null })
      const head = cells.findIndex((x) => x.includes('Quantity') && x.includes('Amount'))
      const at = (row, col) => row[cells[head].indexOf(col)]
      const blank = cells.map((x, i) => [x, i + 1]).filter(([x], i) => i > head && at(x, 'Item') && at(x, 'Amount') == null)
      const [row, n] = blank[0] ?? [[], null]
      const want = `Row ${n}, ${at(row, 'Item')}, ${Number(at(row, 'Quantity')).toLocaleString('en-US')} ${at(row, 'Unit')}, has no amount`
      const pane = await openFile(page, v.file)
      const said = words(await pane.innerText())
      r.check(`${v.variant}: Records asks about the line with no amount, by its row, part and kg`, blank.length === 1 && said.includes(want), { screen: said.match(/Row \d+[^.?]*no amount[^.?]*[.?]?/i)?.[0] ?? said.slice(0, 240), hand: want })
    }
    if (v.outcome === 'reason' && !reasoned) r.check(`${v.variant}: says plainly what it could not read, in the agreed words`, false, { hand: v.reason.words.join(' | '), detail: `no tab's pane says "${v.reason.words[0]}"` })
  }
  await go(page, '/w/records'); await settle(page, 1000)
  await r.shot(page, 'p5-odd-records')
}
