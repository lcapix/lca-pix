// P5 (doc 17 §3): odd files read the same, or say plainly what was not read. Files already worked by hand in
// tests/answers/expected (never a held-out one, never corpus/epd-heldout/, never WV0699 or CC0028), each dropped on
// Records of an empty company by its drop zone. What Records says (the kind, the lines read, what it asks, its flags)
// is compared with the hand reading. The same content in two forms (the six Odoo exports against the same six as one
// workbook; Odoo's BOM against the same BOM kept by hand, its product on every row) gives the same reading and, for
// Odoo, the same products and figures on Products. The local services on 8765 must be up: down is a fail, not a skip.
import fs from 'node:fs'
import path from 'node:path'
import { CORPUS, ROOT, dropFiles, go, newCred, openFile, pick, saveSite, settle, signUp, words } from '../lib/browser.mjs'
import { cell, figure, tableWith } from '../lib/screen.mjs'

const SERVICES = process.env.LCAPIX_SERVICES_URL || 'http://127.0.0.1:8765'
const EXPECTED = path.join(ROOT, 'tests', 'answers', 'expected')
const FORBIDDEN = [/epd-heldout/, /WV0699/i, /CC0028/i]
/** The odd single files, by their answer-set id. */
const ODD = ['green-button', 'grainger-scan', 'dbna-invoice', 'epd-steel-dynamics', 'rover-parts-list']
const ODOO = ['odoo-bom', 'odoo-operations', 'odoo-products', 'odoo-work-centers', 'odoo-manufacturing-orders', 'odoo-work-center-time']
const NYCHA = path.join(CORPUS, 'bills', 'nycha-electric-bills-holmes-towers-2024.csv')
const ODOO_BOOK = path.join(CORPUS, 'erp-odoo', 'odoo-demo-exports-as-tabs.xlsx')
/** How Records words a kind (app/w/records/page.tsx), for the kinds these files are. */
const KIND = { utility_bill: 'utility bill', invoice: 'supplier invoice', epd: 'EPD', bom: 'bill of materials', routing: 'operations (routing)', work_centers: 'work centres', item_master: 'item list', production_orders: 'production orders', work_center_time: 'work-centre time log' }

function expected(id) {
  const e = JSON.parse(fs.readFileSync(path.join(EXPECTED, `${id}.json`), 'utf8'))
  if (e.heldOut) throw new Error(`${id} is held out: P5 never opens it`)
  const file = e.file.root === 'repo' ? path.join(ROOT, e.file.path) : path.join(CORPUS, e.file.path)
  if (FORBIDDEN.some((re) => re.test(file))) throw new Error(`${file} is never opened`)
  return { ...e, abs: file }
}

/** The Odoo BOM kept by hand: the product filled down every row, as the happy path makes it (no value changed). */
function filledBom(outDir) {
  const csv = fs.readFileSync(path.join(CORPUS, 'erp-odoo', 'bills_of_materials.csv'), 'utf8').trim().split('\n')
  let product = '', reference = ''
  const filled = [csv[0], ...csv.slice(1).map((l) => {
    const cells = l.split(',')
    if (cells[0]) { product = cells[0]; reference = cells[1] } else { cells[0] = product; cells[1] = reference }
    return cells.join(',')
  })].join('\n')
  const f = path.join(outDir, 'bills_of_materials-kept-by-hand.csv')
  fs.writeFileSync(f, filled + '\n')
  return f
}

/** Records' row for a file: { kind, n, unit, used, state } as shown. */
async function recordsRows(page) {
  await go(page, '/w/records')
  await page.getByText(/^\d+ files?;/).first().waitFor({ timeout: 120000 })
  await settle(page, 800)
  return (await tableWith(page, 'File', 'State')).map((x) => {
    const f = words(cell(x, 'File'))
    const m = f.match(/^(.*?) (?:(?<kind>[a-zA-Z() -]+?) · (?<n>[\d,]+) (?<unit>lines?|values?)|(?<kind2>[a-zA-Z() -]+?) · (?<none>nothing read|read as its tabs, below)) · used by (?<used>.*)$/)
    return { file: f, name: m?.[1] ?? f, kind: m?.groups?.kind ?? m?.groups?.kind2 ?? null, n: m?.groups?.n ? Number(m.groups.n.replace(/,/g, '')) : 0, none: m?.groups?.none ?? null, used: m?.groups?.used ?? null, state: words(cell(x, 'State')) }
  })
}

async function company(page, r, tag, site) {
  await signUp(page, { name: `${tag} check`, company: `${tag} company` }, newCred(`${tag}_${Date.now().toString(36).toUpperCase()}`))
  await saveSite(page, site)
  r.log(`${tag}: a new company signed up, its site saved`)
}

export default async function p5({ page, r }) {
  // The services read PDFs and scans; P5 fails when they are down.
  const up = await fetch(`${SERVICES}/health`).then((x) => x.ok).catch(() => false)
  r.check(`the local services on ${new URL(SERVICES).port} are up`, up, { detail: up ? undefined : 'down: P5 cannot read a scan or a PDF, and fails rather than skips' })

  const dump = path.join(r.outDir, 'p5')
  fs.mkdirSync(dump, { recursive: true })

  // Company A: the odd single files, the NYCHA bill log and the BOM kept by hand.
  await company(page, r, 'PROMISE_P5_ODD', { name: 'P5 odd files', state: 'North Carolina', region: 'SRVC' })
  const odd = ODD.map(expected)
  const kept = filledBom(dump)
  await dropFiles(page, [...odd.map((e) => e.abs), NYCHA, kept])
  r.log(`dropped ${odd.length + 2} files on Records: ${[...odd.map((e) => path.basename(e.abs)), path.basename(NYCHA), path.basename(kept)].join(', ')}`)
  let rows = await recordsRows(page)
  fs.writeFileSync(path.join(dump, 'records-odd.json'), JSON.stringify(rows, null, 2))
  for (const e of odd) {
    const row = rows.find((x) => x.name === path.basename(e.abs))
    const pane = await openFile(page, path.basename(e.abs))
    const said = words(await pane.innerText())
    fs.writeFileSync(path.join(dump, `${e.id}.txt`), said)
    r.check(`${e.id}: Records names its kind`, row?.kind === KIND[e.kind], { screen: row?.kind ?? 'not listed', hand: KIND[e.kind] ?? e.kind })
    if (e.lines != null) r.check(`${e.id}: Records reads its ${e.lines} lines`, row?.n === e.lines, { screen: row ? `${row.n} ${row.unit ?? ''}${row.none ? ` (${row.none})` : ''}` : 'not listed', hand: e.lines })
    for (const [k, v] of Object.entries(e.totals ?? {})) {
      if (k === 'units') continue
      const shown = said.includes(Number(v).toLocaleString('en-US', { minimumFractionDigits: 2 })) || said.includes(String(v))
      r.check(`${e.id}: its ${k} ${v} is on its reading`, shown, { hand: v })
    }
    const asks = Object.keys(e.questions ?? {}).length
    r.check(`${e.id}: it asks ${asks ? 'what the hand reading asks' : 'nothing beyond confirming'}`, asks ? /needs you|Answer|Use the proposal/.test(said) || /needs you/.test(row?.state ?? '') : true, { screen: row?.state, hand: JSON.stringify(e.questions ?? {}) })
    for (const flag of e.flags ?? []) {
      const word = { ocr: /\bOCR\b|scan/i, totals_do_not_tie: /do(?:es)? not (?:tie|come to|add)/i, module_totals_do_not_tie: /do(?:es)? not (?:tie|come to|add)/i }[flag]
      r.check(`${e.id}: it says ${flag.replace(/_/g, ' ')}`, !!word && word.test(said), { detail: word ? undefined : `no wording known for ${flag}` })
    }
  }
  const silent = rows.filter((x) => x.n === 0 && x.none === 'nothing read' && !/needs you|not read|could not|refused|why/i.test(x.state))
  r.check('no file reads nothing while Records stays silent', !silent.length, { detail: silent.map((x) => `${x.name}: ${x.state}`).join(' | ') || undefined })

  // Company B: the six Odoo exports; company C: the same six as one workbook.
  const odoo = ODOO.map(expected)
  await company(page, r, 'PROMISE_P5_ODOO6', { name: 'P5 Odoo six files', state: 'North Carolina', region: 'SRVC' })
  await dropFiles(page, odoo.map((e) => e.abs))
  const six = await recordsRows(page)
  fs.writeFileSync(path.join(dump, 'records-odoo-six.json'), JSON.stringify(six, null, 2))
  for (const e of odoo) {
    const row = six.find((x) => x.name === path.basename(e.abs))
    r.check(`${e.id}: Records names its kind`, row?.kind === KIND[e.kind], { screen: row?.kind ?? 'not listed', hand: KIND[e.kind] ?? e.kind })
    if (e.lines != null) r.check(`${e.id}: Records reads its ${e.lines} lines`, row?.n === e.lines, { screen: row ? `${row.n}` : 'not listed', hand: e.lines })
  }
  const keptRow = rows.find((x) => x.name === path.basename(kept))
  const bomRow = six.find((x) => x.name === 'bills_of_materials.csv')
  r.check('the BOM kept by hand reads as Odoo\'s BOM', !!keptRow && !!bomRow && keptRow.kind === bomRow.kind && keptRow.n === bomRow.n, { screen: `${keptRow?.kind}, ${keptRow?.n} lines`, hand: `${bomRow?.kind}, ${bomRow?.n} lines (Odoo's own)` })
  const sixProducts = await makeOdooProducts(page, r, 'bills_of_materials.csv', 'operations.csv')

  await company(page, r, 'PROMISE_P5_ODOOBOOK', { name: 'P5 Odoo workbook', state: 'North Carolina', region: 'SRVC' })
  await dropFiles(page, [ODOO_BOOK])
  const book = await recordsRows(page)
  fs.writeFileSync(path.join(dump, 'records-odoo-book.json'), JSON.stringify(book, null, 2))
  for (const e of odoo) {
    const tab = book.find((x) => x.file.includes(`› ${path.basename(e.abs)}`) || x.name.endsWith(path.basename(e.abs)))
    const row = six.find((x) => x.name === path.basename(e.abs))
    r.check(`${e.id}: its tab in the workbook reads as the file does`, !!tab && tab.kind === row?.kind && tab.n === row?.n, { screen: tab ? `${tab.kind}, ${tab.n}` : 'no tab', hand: `${row?.kind}, ${row?.n}` })
  }
  const bookName = path.basename(ODOO_BOOK)
  const bookProducts = await makeOdooProducts(page, r, `${bookName} › bills_of_materials.csv`, `${bookName} › operations.csv`)
  const a = JSON.stringify(sixProducts), b = JSON.stringify(bookProducts)
  r.check('six files and one workbook give the same products and figures', sixProducts.length > 0 && a === b, { screen: b.slice(0, 300), hand: a.slice(0, 300) })

  r.waits('Records says plainly what it did not read, in the agreed words', 'item 5 (what was not read)')
}

/** Products made from the Odoo BOM and operations by the screen's own button; the Products list as shown. */
async function makeOdooProducts(page, r, boms, ops) {
  await go(page, '/w/products')
  await settle(page, 1500)
  await page.getByRole('button', { name: 'From BOMs and routings' }).click()
  const ways = page.getByTestId('product-ways')
  await pick(ways.getByLabel('BOMs (with a product column)'), boms)
  await pick(ways.getByLabel('Operations (optional)'), ops)
  await ways.getByRole('button', { name: 'Make the product' }).click()
  await page.getByText(/^\d+ products?$/).first().waitFor({ timeout: 180000 })
  await settle(page, 2000)
  const list = await tableWith(page, 'Product', 'Cost', 'kg CO2e')
  r.log(`${list.length} products made from ${boms}`)
  return list.map((x) => [cell(x, 'Product'), figure(cell(x, 'Cost')), figure(cell(x, 'kg CO2e'))]).sort((p, q) => p[0].localeCompare(q[0]))
}
