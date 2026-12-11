// P2 (doc 17 §3): the ties hold to the cent. Each tie is added up here from the figures the screen shows (never taken
// from a word such as "tied"), and its totals are the files' own: the profit and loss and the payroll placed to the
// cent, the bills against what the steps carry plus the standing load and the gap, the bills against the products'
// shares, and Home's split of the year's making cost.
import Decimal from 'decimal.js'
import { go, settle, words } from '../lib/browser.mjs'
import { cc0015Hand } from '../lib/hand.mjs'
import { sameAtShown } from '../lib/figures.mjs'
import { cell, tableWith } from '../lib/screen.mjs'
import { pickPlace } from '../setup/cc0015.mjs'
import { ledgerChecks, purchasesHand, readLedger } from './p2-ledger.mjs'

const D = (s) => new Decimal(String(s).replace(/[$,]/g, ''))
const money = (t) => [...String(t ?? '').matchAll(/(−|-)?\$(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?/g)].map((m) => `${m[1] ? '-' : ''}${m[2].replace(/,/g, '')}${m[3] ? `.${m[3]}` : ''}`)
const unit = (t, u) => (String(t ?? '').match(new RegExp(`(\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.(\\d+))?\\s*${u}\\b`)) ?? []).slice(1, 3).filter((x) => x != null).join('.').replace(/,/g, '') || null
const sum = (xs) => xs.reduce((a, b) => a.plus(D(b)), new Decimal(0))

export default async function p2({ page, r }) {
  const hand = cc0015Hand()

  // Pools: each spend file placed in full, its total the file's own.
  await go(page, '/w/site/plant')
  await page.getByTestId('pools').waitFor({ timeout: 60000 })
  await settle(page, 1000)
  const want = { 'CC0015-profit-and-loss-simulated.xlsx': hand.files.pl, 'CC0015-payroll-simulated.xlsx': hand.files.payroll }
  for (const [file, total] of Object.entries(want)) {
    const tie = words(await page.getByTestId('pool-file').filter({ hasText: file }).getByTestId('pool-tie').innerText())
    const [placed, notPlaced, whole] = money(tie)
    r.check(`Pools: ${file} placed + not placed = the file`, D(placed).plus(D(notPlaced)).eq(D(whole)), { screen: tie })
    r.check(`Pools: ${file} is the file's own total`, sameAtShown(whole, total), { screen: whole, hand: total })
    r.check(`Pools: every line of ${file} is placed`, D(notPlaced).eq(0), { screen: notPlaced })
  }

  // Each place's pool, rate and capacity, as its card states them, against the hand work.
  for (const place of ['Machining', 'Assembly and test']) {
    await pickPlace(page, place)
    const box = page.getByTestId('place-capacity')
    await box.waitFor({ timeout: 30000 })
    const pool = money(await box.getByTestId('capacity-pool').innerText())[0]
    const rateLine = words(await box.getByTestId('capacity-rate').innerText())
    const [rp, rate] = money(rateLine)
    const hours = unit(rateLine, 'h')
    const used = words(await box.getByTestId('capacity-used').innerText())
    const h = hand.capacity[place]
    r.check(`${place}: its pool`, sameAtShown(pool, hand.pools[place]), { screen: pool, hand: hand.pools[place] })
    r.check(`${place}: its practical capacity`, hours === h.hours, { screen: hours, hand: h.hours })
    r.check(`${place}: its rate`, sameAtShown(rate, h.rate), { screen: rate, hand: h.rate })
    r.check(`${place}: pool ÷ capacity = rate, as shown`, sameAtShown(rate, D(rp).div(D(hours)).toString()), { screen: rateLine })
    const [usedCost, unusedCost] = money(used)
    r.check(`${place}: used and unused capacity`, sameAtShown(usedCost, h.usedCost) && sameAtShown(unusedCost, h.unusedCost), { screen: used, hand: `used $${h.usedCost}, unused $${h.unusedCost}` })
  }

  // The bills check: per carrier, the bills = what the steps carry + the standing load + the gap, in each of its units.
  const bills = page.getByTestId('bills-check')
  const carriers = await tableWith(page, 'Carrier', 'Metered (the bills)', 'Carried by the steps', 'Standing load', 'Gap')
  for (const row of carriers) {
    const c = words(cell(row, 'Carrier'))
    const cols = ['Metered (the bills)', 'Carried by the steps', 'Standing load', 'Gap'].map((k) => cell(row, k))
    for (const u of [c.startsWith('Electricity') ? 'kWh' : 'MMBtu', 'kg']) {
      const [m, ...rest] = cols.map((x) => unit(x, u))
      r.check(`bills check, ${c}: metered = carried + standing + gap (${u})`, m != null && D(m).eq(sum(rest)), { screen: `${m} vs ${rest.join(' + ')}` })
    }
    const [m, ...rest] = cols.map((x) => money(x)[0])
    r.check(`bills check, ${c}: metered = carried + standing + gap ($)`, m != null && D(m).eq(sum(rest)), { screen: `${m} vs ${rest.join(' + ')}` })
  }
  const restLine = words(await bills.locator('p').filter({ hasText: /^The steps carry/ }).first().innerText())
  const [, restCost, spend] = money(restLine)
  r.check('bills check: the rest shared to the products', sameAtShown(restCost, hand.rest.total), { screen: restCost, hand: hand.rest.total })
  r.check('bills check: the spend placed at the site\'s rest', sameAtShown(spend, hand.rest.spend), { screen: spend, hand: hand.rest.spend })

  // Site: the bills reach the products, to the cent and the gram, added up here.
  await go(page, '/w/site')
  await page.getByText('Records against the products').first().waitFor({ timeout: 60000 })
  await settle(page, 800)
  const tie = await tableWith(page, '$', 'kg CO2e')
  const first = tie[0]
  const parts = tie.slice(1)
  const costs = parts.map((x) => money(cell(x, '$'))[0])
  const kgs = parts.map((x) => unit(cell(x, 'kg CO2e'), 'kg'))
  r.check('Site: the bills = carried + each product\'s share + not shared ($)', D(money(cell(first, '$'))[0]).eq(sum(costs)), { screen: `${money(cell(first, '$'))[0]} vs ${costs.join(' + ')}` })
  r.check('Site: the bills = carried + each product\'s share + not shared (kg)', D(unit(cell(first, 'kg CO2e'), 'kg')).eq(sum(kgs)), { screen: `${unit(cell(first, 'kg CO2e'), 'kg')} vs ${kgs.join(' + ')}` })
  r.check('Site: the bills are the bills check\'s', D(money(cell(first, '$'))[0]).eq(D(hand.rest.bills).plus(D(money(cell(parts[0], '$'))[0]))), { screen: money(cell(first, '$'))[0], hand: `${hand.rest.bills} not carried + what the steps carry` })

  // Home: the year's making cost split, its lines adding to its total; the parts gap shown, not spread.
  await go(page, '/w')
  await page.getByText(/^What making cost in/).first().waitFor({ timeout: 60000 })
  await settle(page, 800)
  const split = await tableWith(page, 'Where it went', 'Amount', 'Share')
  const all = split.find((x) => /^All of making/.test(cell(x, 'Where it went')))
  const lines = split.filter((x) => x !== all).map((x) => money(cell(x, 'Amount'))[0])
  r.check('Home: the year\'s making cost = its lines', !!all && D(money(cell(all, 'Amount'))[0]).eq(sum(lines)), { screen: `${money(cell(all, 'Amount'))[0]} vs ${lines.join(' + ')}` })
  const pl = D(hand.files.pl)
  const head = words(await page.getByText(/^the accounts' energy lines/i).first().innerText())
  const outside = money(head)
  // The profit and loss less its sales and what it places outside the plant's cost is the year's making cost.
  r.check('Home: the making cost is the profit and loss less sales and what is placed outside', D(money(cell(all, 'Amount'))[0]).eq(pl.minus(D(outside[1])).minus(D(outside[2]))), { screen: `${money(cell(all, 'Amount'))[0]}; ${head}`, hand: `${hand.files.pl} less the two` })
  const partsCheck = words(await page.getByText(/^Parts check:/).first().innerText())
  r.check('Home: the parts check shows the gap and does not spread it', /it is shown, not spread/.test(partsCheck), { screen: partsCheck.slice(0, 200) })

  // The site ledger (item 1), before the purchases: R5a's dollars, every materials dollar in Materials. With the
  // purchases it is P2's last journey (p2-ledger.mjs), once the other checks have read the plant.
  const L = await readLedger(page)
  await r.shot(page, 'p2-ledger')
  ledgerChecks(r, L, purchasesHand(), 'before')
}

export { purchasesLast as last } from './p2-ledger.mjs'
