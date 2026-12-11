// P1 (doc 17 §3): a stranger's files lead to cost and kg CO2e per product. The base plant's files, dropped on an empty
// company, give each product the hand script's cost and kg, read off every screen that names them, at the screen's own
// rounding. Its recipe lists the parts the plant's own sheet names, and every input names where it came from.
import fs from 'node:fs'
import path from 'node:path'
import * as XLSX from 'xlsx'
import { CORPUS, go, settle, words } from '../lib/browser.mjs'
import { cc0015Hand } from '../lib/hand.mjs'
import { sameAtShown } from '../lib/figures.mjs'
import { cell, figure, productHeader, tableWith, tablesWith } from '../lib/screen.mjs'
import { BOOK, FILES } from '../setup/cc0015.mjs'
// P1's second journey, a product built by clicks from the Library. It adds a product, so run.mjs runs it after every
// other check has read the plant as the hand work has it.
export { libraryProduct as last } from './p1-library.mjs'

const same = (r, what, shown, hand) => r.check(what, sameAtShown(shown, hand), { screen: shown ?? 'not shown', hand })

/** The plant's own parts sheet, read here with a sheet reader (no app code): { product: [{ part, qty, unit }] }. */
function partsSheet() {
  const wb = XLSX.read(fs.readFileSync(path.join(CORPUS, 'base-plant-cc0015', BOOK)))
  const rows = XLSX.utils.sheet_to_json(wb.Sheets.Parts, { header: 1, defval: '' })
  const head = rows.findIndex((r) => r[0] === 'Product' && r[1] === 'Part')
  const out = {}
  for (const r of rows.slice(head + 1)) if (r[0]) (out[r[0]] ??= []).push({ part: String(r[1]), qty: String(r[2]), unit: String(r[3]) })
  return out
}

export default async function p1({ page, r, base }) {
  const hand = cc0015Hand()

  // Records: each file the plant gave is listed, read (some lines), and nothing waits on the person.
  await go(page, '/w/records')
  await page.getByText(/^\d+ files?;/).first().waitFor({ timeout: 60000 })
  const recs = await tableWith(page, 'File', 'State')
  for (const f of FILES) {
    const row = recs.find((x) => cell(x, 'File').startsWith(f))
    // A workbook is read as its tabs (2026-12-11: its row no longer counts "1 value"): read when a tab of it is listed.
    const tabs = recs.filter((x) => cell(x, 'File').startsWith(`${f} ›`)).length
    const n = Number(cell(row, 'File')?.match(/(\d+) (?:lines?|values?)/)?.[1] ?? 0) || (/\bworkbook\b/.test(cell(row, 'File') ?? '') ? tabs : 0)
    r.check(`Records lists ${f}, read`, !!row && n > 0 && /in the numbers|ready/.test(cell(row, 'State')), { screen: row ? words(`${cell(row, 'File')} | ${cell(row, 'State')}`) : 'not listed' })
  }
  const queue = words(await page.getByText(/^\d+ files?;/).first().innerText())
  r.check('Records: nothing waits on the person', /nothing waiting on you|none waiting/.test(queue), { screen: queue })

  // Products list.
  await go(page, '/w/products')
  await page.getByText(/^\d+ products?$/).first().waitFor({ timeout: 60000 })
  const list = await tableWith(page, 'Product', 'Cost', 'kg CO2e')
  // Home's ranking, Forecast's first year and the pack's line, read once.
  await go(page, '/w'); await settle(page, 1500)
  const home = await tableWith(page, 'Product', 'kg CO2e per unit', 'Cost per unit')
  await go(page, '/w/forecast'); await settle(page, 1500)
  const fc = await tableWith(page, 'Year', 'Product', '$ a piece', 'kg CO2e a piece')
  const first = Math.min(...fc.map((x) => Number(cell(x, 'Year'))))
  await go(page, '/w/reports'); await settle(page, 1500)
  const pack = await page.getByRole('main').innerText()

  const sheet = partsSheet()
  for (const [name, h] of Object.entries(hand.products)) {
    const id = base.id[name]
    const row = list.find((x) => cell(x, 'Product') === name)
    same(r, `${name}: cost on Products`, figure(cell(row, 'Cost')), h.costExact)
    same(r, `${name}: kg on Products`, figure(cell(row, 'kg CO2e')), h.kg)
    const head = await productHeader(page, id)
    same(r, `${name}: cost on its page`, head.cost, h.costExact)
    same(r, `${name}: kg on its page`, head.kg, h.kg)
    const hr = home.find((x) => cell(x, 'Product') === name)
    same(r, `${name}: cost on Home`, figure(cell(hr, 'Cost per unit')), h.costExact)
    same(r, `${name}: kg on Home`, figure(cell(hr, 'kg CO2e per unit')), h.kg)
    const fr = fc.find((x) => cell(x, 'Product') === name && Number(cell(x, 'Year')) === first)
    same(r, `${name}: cost on Forecast, ${first}`, figure(cell(fr, '$ a piece')), h.costExact)
    same(r, `${name}: kg on Forecast, ${first}`, figure(cell(fr, 'kg CO2e a piece')), h.kg)
    const line = pack.match(new RegExp(`from ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} = [\\s\\S]*?its whole footprint on Products is ([\\d.]+) kg CO2e a piece`))
    same(r, `${name}: kg in the customer pack`, line?.[1] ?? null, h.kg)

    // History: the version in force is the one the header shows.
    await page.getByRole('tab', { name: /^History/ }).click()
    await settle(page, 800)
    const hist = await tableWith(page, 'Version', 'Saved')
    const now = hist[0]
    const costHead = Object.keys(now ?? {}).find((k) => /^cost per/i.test(k))
    const kgHead = Object.keys(now ?? {}).find((k) => /^kg co2e per/i.test(k))
    same(r, `${name}: cost of the version in force on History (${cell(now, 'Version')})`, figure(now?.[costHead]), h.costExact)
    same(r, `${name}: kg of the version in force on History (${cell(now, 'Version')})`, figure(now?.[kgHead]), h.kg)

    // Recipe: the parts the plant's own sheet names for it, at its quantities.
    await page.getByRole('tab', { name: /^Recipe/ }).click()
    await settle(page, 800)
    const said = words(await page.getByRole('main').innerText())
    r.check(`${name}: the Recipe tab explodes`, !/cannot be exploded/i.test(said), { screen: said.match(/[^.]*cannot be exploded[^.]*/i)?.[0] })
    const recipe = (await tablesWith(page, 'Component', 'Quantity', 'Unit'))[0] ?? []
    const want = sheet[name] ?? []
    const got = recipe.map((x) => `${cell(x, 'Component')} ${cell(x, 'Quantity')} ${cell(x, 'Unit')}`).sort()
    const exp = want.map((x) => `${x.part} ${x.qty} ${x.unit}`).sort()
    r.check(`${name}: Recipe lists the sheet's parts`, want.length > 0 && JSON.stringify(got) === JSON.stringify(exp), { screen: got.join('; ') || 'none', hand: exp.join('; ') })

    // Inventory: every input names where it came from, and an amount read from a file opens that file.
    await page.getByRole('tab', { name: /^Inventory/ }).click()
    await page.getByTestId('inventory').waitFor({ timeout: 30000 })
    // Each row's sources sit behind its "Sources" fold (2026-12-11 writing cut): open them, as a person would.
    await settle(page, 800)
    const flows = page.getByTestId('inventory').getByTestId('inv-flow')
    const n = await flows.count()
    const bare = []
    for (let i = 0; i < n; i++) {
      const t = words(await flows.nth(i).innerText())
      if (/no source\s*$/.test(t)) bare.push(t.slice(0, 60))
    }
    r.check(`${name}: every Inventory input names its source`, n > 0 && !bare.length, { screen: `${n} inputs`, detail: bare.join(' | ') || undefined })
    const links = page.getByTestId('inventory').getByRole('link', { name: /row \d+/ })
    if (await links.count()) {
      const label = words(await links.first().innerText())
      const file = label.split(' row ')[0].replace(/ › .*$/, '').trim()
      await links.first().click()
      await settle(page, 1500)
      const there = words(await page.getByRole('main').innerText())
      r.check(`${name}: an amount's source opens its file`, there.includes(file), { screen: new URL(page.url()).pathname, detail: label })
    } else {
      r.check(`${name}: an amount's source opens its file`, false, { detail: 'no amount names a file row with a link' })
    }
  }
}
