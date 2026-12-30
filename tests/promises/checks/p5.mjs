// P5 (doc 17 §3): odd files read the same, or say plainly what was not read. Files already worked by hand in
// tests/answers/expected (never a held-out one, never corpus/epd-heldout/, never WV0699 or CC0028), each dropped on
// Records of an empty company by its drop zone. What Records says (the kind, the lines read, what it asks, its flags)
// is compared with the hand reading. The same content in two forms (the six Odoo exports against the same six as one
// workbook; Odoo's BOM against the same BOM kept by hand, its product on every row) gives the same reading and, for
// Odoo, the same products and figures on Products. The local services on 8765 must be up: down is a fail, not a skip.
import fs from 'node:fs'
import path from 'node:path'
import { CORPUS, ROOT, dropFiles, go, newCred, openFile, pick, saveSite, settle, signUp, words } from '../lib/browser.mjs'
import { cell, figure, productHeader, tableWith } from '../lib/screen.mjs'
import { oddFiles } from './p5-odd.mjs'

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

/** Records' row for a file: { kind, n, unit, used, state } as shown. A workbook's row has no count (2026-12-11): its tabs
 * are rows of their own. */
export async function recordsRows(page) {
  await go(page, '/w/records')
  await page.getByText(/^\d+ files?;/).first().waitFor({ timeout: 120000 })
  await settle(page, 800)
  return (await tableWith(page, 'File', 'State')).map((x) => {
    const f = words(cell(x, 'File'))
    const m = f.match(/^(.*?) (?:(?<kind>[a-zA-Z() -]+?) · (?<n>[\d,]+) (?<unit>lines?|values?)|(?<kind2>[a-zA-Z() -]+?) · (?<none>nothing read|read as its tabs, below)|(?<kind3>workbook)) · used by (?<used>.*)$/)
    return { file: f, name: m?.[1] ?? f, kind: m?.groups?.kind ?? m?.groups?.kind2 ?? m?.groups?.kind3 ?? null, n: m?.groups?.n ? Number(m.groups.n.replace(/,/g, '')) : 0, none: m?.groups?.none ?? null, used: m?.groups?.used ?? null, state: words(cell(x, 'State')) }
  })
}

async function company(page, r, tag, site) {
  await signUp(page, { name: `${tag} check`, company: `${tag} company` }, newCred(`${tag}_${Date.now().toString(36).toUpperCase()}`))
  await saveSite(page, site)
  r.log(`${tag}: a new company signed up, its site saved`)
}

/** What Records says of a file, as a person follows it: the pane (its reading confirmed by its own button when it asks
 * for that first), and, when the pane sends the person to the Review queue, that document's review too. */
export async function statement(page, name, answer) {
  let pane = await openFile(page, name)
  let said = words(await pane.innerText())
  const confirm = pane.getByRole('button', { name: 'Confirm the reading' })
  if (/check how we read/i.test(said) && (await confirm.count()) && !(await confirm.first().isDisabled())) {
    await confirm.first().click()
    await settle(page, 2500)
    pane = await openFile(page, name)
    said = `${said} || after Confirm the reading: ${words(await pane.innerText())}`
  }
  // A question the file raises is answered as a person would here: the app's proposal, which P5 checks against the hand
  // answer before it reads on (answer, the hand answer when the expected file names one).
  const use = pane.getByRole('button', { name: 'Use the proposal' })
  if (answer && (await use.count())) {
    const proposed = words(await pane.innerText()).match(/Proposed: (\S+)/)?.[1]
    if (proposed === answer) {
      for (let i = 0; i < (await use.count()); i++) await use.nth(i).click()
      await pane.getByRole('button', { name: 'Save answers' }).click()
      await settle(page, 2500)
      pane = await openFile(page, name)
      said = `${said} || after the proposal (${proposed}) was used: ${words(await pane.innerText())}`
    } else said = `${said} || the proposal (${proposed}) is not the hand answer (${answer}), so it was not used`
  }
  if (/on the Review queue/.test(said)) {
    await go(page, '/w/records/documents')
    const open = page.getByRole('button', { name: new RegExp(`^(Review|Open) ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) })
    await open.first().waitFor({ timeout: 60000 })
    await open.first().click()
    await settle(page, 1500)
    said = `${said} || on the Review queue: ${words(await page.getByRole('main').innerText())}`
  }
  return said
}

/** A confirmed parts list made into a product on Products ("From a parts list"), as a person does, then its header cost
 * and its Recipe's pieces and purchases against the hand reading (totals.amount, totals.units, afterAnswers.pieces). */
async function partsListProduct(page, r, e) {
  const file = path.basename(e.abs)
  const name = `From ${file}`
  await go(page, '/w/products')
  await settle(page, 1000)
  await page.getByRole('button', { name: 'From a parts list' }).click()
  const ways = page.getByTestId('product-ways')
  await ways.getByRole('textbox', { name: 'Name' }).fill(name)
  await pick(ways.getByLabel('Parts list (confirmed)'), file)
  await ways.getByRole('button', { name: 'Make the product' }).click()
  const link = page.getByRole('link', { name, exact: true })
  await link.waitFor({ timeout: 120000 })
  await link.click()
  await page.waitForURL(/\/w\/products\/[^/?]+/, { timeout: 60000 })
  await settle(page, 1500)
  const id = decodeURIComponent(new URL(page.url()).pathname.split('/').pop())
  const head = await productHeader(page, id)
  r.check(`${e.id}: its product costs the list's amount`, figure(head.cost) != null && Math.abs(figure(head.cost) - Number(e.totals.amount)) < 0.005, { screen: head.cost ?? 'not shown', hand: e.totals.amount })
  await page.getByRole('tab', { name: /^Recipe/ }).click()
  await settle(page, 800)
  const said = words(await page.getByRole('main').innerText())
  const m = said.match(/([\d,.]+) pieces(?: in ([\d,.]+) purchases)?/) // the purchases are said only where they differ from the pieces
  const pieces = m ? Number(m[1].replace(/,/g, '')) : null, purchases = m ? Number((m[2] ?? m[1]).replace(/,/g, '')) : null
  r.check(`${e.id}: its Recipe counts ${e.afterAnswers?.pieces} pieces in ${e.totals.units} purchases`, pieces === e.afterAnswers?.pieces && purchases === e.totals.units, { screen: m?.[0] ?? said.slice(0, 160), hand: `${e.afterAnswers?.pieces} pieces in ${e.totals.units} purchases` })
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
    // rover-parts-list: its one question (packs or pieces) has the hand answer packs (afterAnswers.pieces 792 is packs x per pack).
    const said = await statement(page, path.basename(e.abs), e.questions?.pack ? 'packs' : null)
    fs.writeFileSync(path.join(dump, `${e.id}.txt`), said)
    r.check(`${e.id}: Records names its kind`, row?.kind === KIND[e.kind], { screen: row?.kind ?? 'not listed', hand: KIND[e.kind] ?? e.kind })
    if (e.lines != null) r.check(`${e.id}: Records reads its ${e.lines} lines`, row?.n === e.lines, { screen: row ? `${row.n} ${row.unit ?? ''}${row.none ? ` (${row.none})` : ''}` : 'not listed', hand: e.lines })
    // A parts list leads to a product: its total is the product's, checked there (the pane shows a part of its lines).
    if (e.intake === 'product' && e.kind === 'bom') await partsListProduct(page, r, e)
    else for (const [k, v] of Object.entries(e.totals ?? {})) {
      if (k === 'units') continue
      const printed = said.includes(Number(v).toLocaleString('en-US', { minimumFractionDigits: 2 })) || said.includes(String(v))
      // Or the line amounts the reading shows add to it (a bill's charges, each on its line).
      const lines = [...said.matchAll(new RegExp(`${path.basename(e.abs).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} line \\d+ (-?[\\d,]+\\.\\d{2})\\b`, 'g'))].map((m) => Number(m[1].replace(/,/g, '')))
      const added = lines.length && Math.abs(lines.reduce((a, b) => a + b, 0) - Number(v)) < 0.005
      r.check(`${e.id}: its ${k} ${v} is on its reading, or its lines add to it`, printed || !!added, { screen: printed ? 'printed' : lines.length ? `lines ${lines.join(' + ')}` : 'not on screen', hand: v })
    }
    const asks = Object.keys(e.questions ?? {}).length
    r.check(`${e.id}: it asks ${asks ? 'what the hand reading asks' : 'nothing beyond confirming'}`, asks ? /needs you|Answer|Use the proposal/.test(said) || /needs you/.test(row?.state ?? '') : true, { screen: row?.state, hand: JSON.stringify(e.questions ?? {}) })
    for (const flag of e.flags ?? []) {
      // The app's own sentences for a total that does not hold (lib/intake: "is not the amount due", "the subtotal says",
      // "not the document's total", "but its Total column says").
      const notTie = /do(?:es)? not (?:tie|come to|add)|is not the amount due|the subtotal says|not the document's total|but its Total column says|is not \$?[\d.,]+/i
      const word = { ocr: /\bOCR\b|is a scan/i, totals_do_not_tie: notTie, module_totals_do_not_tie: notTie }[flag]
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
  const sixProducts = await makeOdooProducts(page, r, 'bills_of_materials.csv', 'operations.csv', 'work_centers.csv', 'products.csv')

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
  const bookProducts = await makeOdooProducts(page, r, `${bookName} › bills_of_materials.csv`, `${bookName} › operations.csv`, `${bookName} › work_centers.csv`, `${bookName} › products.csv`)
  const a = JSON.stringify(sixProducts), b = JSON.stringify(bookProducts)
  const figures = sixProducts.filter((x) => figure(x[1]) != null || figure(x[2]) != null).length
  r.check('six files and one workbook give the same products and figures', sixProducts.length > 0 && a === b, { screen: b.slice(0, 300), hand: a.slice(0, 300), detail: `${figures} of ${sixProducts.length} products show a figure; the rest say what the cell says` })

  // Item 5: the base plant's own files made messy, each read as its parent or said plainly what was not read.
  await oddFiles({ page, r })
}

/** Products made from the Odoo BOM and operations by the screen's own button; the Products list as shown. */
async function makeOdooProducts(page, r, boms, ops, rates, prices) {
  await go(page, '/w/products')
  await settle(page, 1500)
  await page.getByRole('button', { name: 'From BOMs and routings' }).click()
  const ways = page.getByTestId('product-ways')
  await pick(ways.getByLabel('BOMs (with a product column)'), boms)
  await pick(ways.getByLabel('Operations (optional)'), ops)
  // All four boxes, as a person with Odoo's exports fills them: without rates or prices nothing is priced.
  await pick(ways.getByLabel('Work centre rates (optional)'), rates)
  await pick(ways.getByLabel('Item prices (optional)'), prices)
  await ways.getByRole('button', { name: 'Make the product' }).click()
  await page.getByText(/^\d+ products?$/).first().waitFor({ timeout: 180000 })
  await settle(page, 2000)
  r.log(`products made from ${boms}`)
  // The Library's suggested datasets, used by its own button, so the products carry a figure to compare.
  await go(page, '/w/library')
  await settle(page, 1500)
  const all = page.getByRole('button', { name: /^Use the first match for all \d+ items whose material is stated$/ })
  if (await all.count()) {
    const label = words(await all.innerText())
    await all.click()
    await page.getByRole('status').filter({ hasText: /suggested datasets used/ }).first().waitFor({ timeout: 120000 })
    r.log(`Library: ${label}`)
  } else if (await page.getByRole('button', { name: 'Use this', exact: true }).count()) {
    await page.getByRole('button', { name: 'Use this', exact: true }).first().click()
    await settle(page, 2000)
    r.log('Library: the one suggested dataset used')
  } else r.log('Library: no dataset suggested')
  await go(page, '/w/products')
  await page.getByText(/^\d+ products?$/).first().waitFor({ timeout: 60000 })
  await settle(page, 1500)
  const list = await tableWith(page, 'Product', 'Cost', 'kg CO2e')
  // The cells as shown ("no number" is a statement too), so the two forms are compared on what a person reads.
  return list.map((x) => [cell(x, 'Product'), cell(x, 'Cost'), cell(x, 'kg CO2e')]).sort((p, q) => p[0].localeCompare(q[0]))
}
