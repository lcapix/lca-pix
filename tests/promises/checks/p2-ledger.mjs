// P2's site ledger part (doc 14 R6.14 item 1; doc 17 P2): Site's "Where the $X it cost to make things went", read off
// the screen and added up here, against the purchases hand set (research/v2/redesign/answer-sets/purchases:
// purchases-hand.py, run as it stands; its .out.json and .out.txt). Two states of the base plant:
//   before the purchases: R5a's dollars in the products and in unused capacity, every materials dollar in Materials;
//   after the plant's purchases ledger is dropped on Records and confirmed (P2's last journey, run once the other checks
//   have read the plant as their hand work has it): the three parts priced from the purchases land in the products.
import fs from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import { CORPUS, dropFiles, go, settle, words, workFile } from '../lib/browser.mjs'
import { P1, P2 } from '../lib/hand.mjs'
import { sameAtShown } from '../lib/figures.mjs'
import { cell, productHeader, tablesWith } from '../lib/screen.mjs'

const LCA = process.env.LCA_ROOT
const SET = path.join(LCA ?? '', 'research', 'v2', 'redesign', 'answer-sets', 'purchases')
const PURCHASES = path.join(CORPUS, 'base-plant-cc0015', 'CC0015-purchases-2023-simulated.xlsx')
const D = (s) => new Decimal(String(s).replace(/[$,%]/g, ''))
const money = (t) => [...String(t ?? '').matchAll(/(−|-)?\$(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?/g)].map((m) => `${m[1] ? '-' : ''}${m[2].replace(/,/g, '')}${m[3] ? `.${m[3]}` : ''}`)
const share = (part, whole) => D(part).div(D(whole)).times(100).toString()

/** The hand set's figures, before and after the purchases. */
export function purchasesHand() {
  const out = JSON.parse(fs.readFileSync(path.join(SET, 'purchases-hand.out.json'), 'utf8'))
  const text = fs.readFileSync(path.join(SET, 'purchases-hand.out.txt'), 'utf8')
  const r5a = text.match(/^R5a: the year in the products \$([\d.]+), unused capacity \$([\d.]+); Aerospace filtration, product 1 \$([\d.]+) a piece, Aerospace filtration, product 2 \$([\d.]+)/m)
  if (!r5a) throw new Error('purchases-hand.out.txt has no R5a line')
  const base = out.ledger.base
  const before = {
    landings: [['In the products', r5a[1]], ['Unused capacity', r5a[2]], ['Materials', out.ledger.materials], ['Not placed yet', '0.00']],
    perUnit: { [P1]: r5a[3], [P2]: r5a[4] },
  }
  const after = {
    landings: out.ledger.landings.map(([label, amount]) => [label, amount]),
    perUnit: Object.fromEntries(out.products.map((p) => [p.product, p.perPieceAfter])),
    parts: Object.fromEntries(out.ledger.byProduct.map((p) => [p.product, p.parts])),
    inProducts: out.ledger.inProducts,
    priced: out.priced,
  }
  return { base, before, after, units: Object.fromEntries(out.products.map((p) => [p.product, p.units])) }
}

/** What Site's ledger shows: its headline, the four landings, the sentence under them, and its tables once opened. */
export async function readLedger(page) {
  await go(page, '/w/site')
  const landings = page.getByTestId('site-ledger-landings')
  await landings.waitFor({ timeout: 60000 })
  await settle(page, 1000)
  const section = page.getByTestId('site-ledger')
  const headline = words(await page.getByRole('heading').filter({ hasText: /^Where the \$/ }).first().innerText().catch(() => ''))
  const items = (await landings.locator('li').allInnerTexts()).map(words).map((t) => {
    const m = t.match(/^(.*?) \$([\d,]+\.\d{2}) · ([\d.]+)%$/)
    return m ? { label: m[1], amount: m[2].replace(/,/g, ''), share: m[3], said: t } : { label: t, amount: null, share: null, said: t }
  })
  const said = words(await section.locator('.ds-summary-line p').first().innerText().catch(() => ''))
  const open = page.getByRole('button', { name: 'See every line' })
  if ((await open.getAttribute('aria-expanded')) !== 'true') await open.click()
  await page.getByTestId('site-ledger-lines').waitFor({ state: 'visible', timeout: 30000 })
  await settle(page, 500)
  const products = (await tablesWith(page, 'Product', 'Made', 'In all', 'A unit'))[0] ?? []
  const parts = (await tablesWith(page, 'Part', 'Bought', 'Price', 'Used in the products', 'Left'))[0] ?? []
  return { headline, items, said, products, parts }
}

/** The ledger against the hand: each landing and its share, the headline's total, the landings adding to it, each
 * product's dollars a unit (and with the purchases, its parts). */
export function ledgerChecks(r, L, hand, state) {
  const want = hand[state]
  const tag = state === 'before' ? 'before the purchases' : 'with the purchases'
  const head = money(L.headline)[0]
  r.check(`Site ledger, ${tag}: the headline's cost of making is the profit and loss's`, !!head && D(head).eq(D(hand.base)), { screen: L.headline || 'no "Where the $..." heading', hand: hand.base })
  for (const [label, amount] of want.landings) {
    const got = L.items.find((x) => x.label === label)
    r.check(`Site ledger, ${tag}: ${label}`, !!got && D(got.amount ?? -1).eq(D(amount)), { screen: got?.said ?? `landings: ${L.items.map((x) => x.label).join(', ')}`, hand: amount })
    r.check(`Site ledger, ${tag}: ${label}'s share`, !!got && sameAtShown(got.share, share(amount, hand.base)), { screen: got?.share, hand: share(amount, hand.base) })
  }
  const sum = L.items.reduce((a, x) => a.plus(D(x.amount ?? 0)), new Decimal(0))
  r.check(`Site ledger, ${tag}: the landings add to the headline, to the cent`, !!head && sum.eq(D(head)), { screen: `${L.items.map((x) => x.amount).join(' + ')} vs ${head}` })
  r.check(`Site ledger, ${tag}: it says every dollar has a line`, /every dollar has a line/i.test(L.said), { screen: L.said })
  const rows = L.products.filter((x) => !/^In the products/.test(cell(x, 'Product')))
  for (const [name, per] of Object.entries(want.perUnit)) {
    const row = rows.find((x) => cell(x, 'Product') === name)
    r.check(`Site ledger, ${tag}: ${name}, dollars a unit`, !!row && sameAtShown(money(cell(row, 'A unit'))[0] ?? D(cell(row, 'A unit') ?? 'NaN').toString(), per), { screen: row ? cell(row, 'A unit') : 'no row', hand: per })
  }
  const total = L.products.find((x) => /^In the products/.test(cell(x, 'Product')))
  const allIn = rows.map((x) => money(cell(x, 'In all'))[0] ?? '0')
  r.check(`Site ledger, ${tag}: the products add to "In the products"`, !!total && allIn.reduce((a, b) => a.plus(D(b)), new Decimal(0)).eq(D(money(cell(total, 'In all'))[0])), { screen: `${allIn.join(' + ')} vs ${total ? cell(total, 'In all') : 'no total row'}` })
  if (state === 'after') {
    for (const [name, parts] of Object.entries(want.parts)) {
      const row = rows.find((x) => cell(x, 'Product') === name)
      const got = row ? money(cell(row, "Parts at the purchases' prices"))[0] : null
      r.check(`Site ledger, with the purchases: ${name}'s parts at the purchases' prices`, !!got && D(got).eq(D(parts)), { screen: got ?? 'no "Parts at the purchases\' prices" column', hand: parts })
    }
    const gotParts = total ? money(cell(total, "Parts at the purchases' prices"))[0] : null
    r.check('Site ledger, with the purchases: the parts in the products', !!gotParts && D(gotParts).eq(D(want.inProducts)), { screen: gotParts, hand: want.inProducts })
    for (const p of want.priced) {
      const row = L.parts.find((x) => cell(x, 'Part') === p.item)
      const price = row ? (String(cell(row, 'Price')).match(/\$?([\d.,]+)/)?.[1] ?? '').replace(/,/g, '') : null
      r.check(`Site ledger, with the purchases: ${p.item} priced from the purchases`, !!row && sameAtShown(price, p.price) && D(money(cell(row, 'Left'))[0] ?? -1).eq(0), { screen: row ? `${cell(row, 'Bought')} | ${cell(row, 'Price')} | left ${cell(row, 'Left')}` : 'no row', hand: `${p.quantityWords} ${p.unit} for ${p.amountWords}, $${p.price}/${p.unit}, left $0.00` })
    }
  }
}

/** P2's last journey: the plant's purchases ledger dropped on Records and confirmed by its buttons, then the ledger and
 * both product pages against the hand set. */
export async function purchasesLast({ page, r, base }) {
  const hand = purchasesHand()
  await dropFiles(page, [PURCHASES])
  await workFile(page, path.basename(PURCHASES), { log: (s) => r.log(`records: ${s}`) })
  r.log(`dropped ${path.basename(PURCHASES)} on Records and confirmed it`)
  const L = await readLedger(page)
  await r.shot(page, 'p2-ledger-with-purchases')
  ledgerChecks(r, L, hand, 'after')
  for (const [name, per] of Object.entries(hand.after.perUnit)) {
    const h = await productHeader(page, base.id[name])
    r.check(`${name}: the product page's cost with its parts priced from the purchases`, sameAtShown(h.cost, per), { screen: h.cost ?? h.said.join(' | '), hand: per })
  }
}
