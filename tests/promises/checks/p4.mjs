// P4 (doc 17 §3): the step panel and the Inventory tab edit the model. On product 1 of the base plant: each step box
// opens its panel; every row's working holds (amount x factor = carbon, amount x price = cost) on the shown digits; the
// rows add to the step and the steps to the product, on screen; Enter sends nothing; Save keeps the change; Inventory
// lists the same inputs with the same totals and edits the model the same way. Everything edited is put back.
import Decimal from 'decimal.js'
import { go, settle, words } from '../lib/browser.mjs'
import { cc0015Hand, P1 } from '../lib/hand.mjs'
import { productHolds, sameAtShown } from '../lib/figures.mjs'
import { productHeader } from '../lib/screen.mjs'

const D = (s) => new Decimal(String(s).replace(/[$,]/g, ''))
const plain = (s) => String(s).replace(/[$,]/g, '')
const places = (s) => (plain(s).split('.')[1] ?? '').length
const half = (s) => new Decimal(5).times(new Decimal(10).pow(-(places(s) + 1)))
/** "0.3 kg x 4.64662441 kg/kg = 1.394 kg" -> ['0.3', '4.64662441', '1.394'] */
const working = (t) => { const m = String(t).match(/([\d.,]+)\s*[^\d\s$]*\s*x\s*\$?([\d.,]+)[^=]*=\s*\$?([\d.,]+)/); return m ? [plain(m[1]), plain(m[2]), plain(m[3])] : null }
const money = (t) => String(t ?? '').match(/\$([\d,]+(?:\.\d+)?)/)?.[1]?.replace(/,/g, '') ?? null
const kg = (t) => String(t ?? '').match(/([\d,]+(?:\.\d+)?)\s*kg/)?.[1]?.replace(/,/g, '') ?? null
/** Shown figures add to a shown total within the rounding of every figure shown. */
const addsUp = (parts, total) => parts.reduce((a, b) => a.plus(D(b)), new Decimal(0)).minus(D(total)).abs().lte(parts.reduce((a, b) => a.plus(half(b)), half(total)))

async function openProduct(page, id) {
  await go(page, `/w/products/${encodeURIComponent(id)}`)
  await page.getByTestId('as-made-drawing').waitFor({ timeout: 60000 })
  await settle(page, 800)
}
async function openStep(page, step) {
  await page.getByTestId('as-made-step').filter({ hasText: step }).first().click()
  const panel = page.getByTestId('operation-editor')
  await panel.waitFor({ timeout: 30000 })
  await settle(page, 400)
  return panel
}
async function stepFigures(panel) {
  const t = words(await panel.getByTestId('step-figures').innerText())
  return { cost: money(t), kg: kg(t), said: t }
}

export default async function p4({ page, w, r, base }) {
  const id = base.id[P1]
  const hand0 = cc0015Hand()
  const handAl = cc0015Hand({ al: '0.35' })
  await openProduct(page, id)

  // 1 and 2: each step box opens its panel; each row's working holds; the rows add to the step.
  const boxes = page.getByTestId('as-made-step')
  const n = await boxes.count()
  r.check('product 1: its steps are drawn as boxes', n === 2, { screen: `${n} boxes` })
  const stepCosts = []
  const stepNames = []
  for (let i = 0; i < n; i++) {
    const boxText = words(await boxes.nth(i).innerText())
    const name = boxText.match(/(\d+ [A-Z][A-Za-z ]*?)(?= \d+ inputs?\b| \d+ rates?\b| \$)/)?.[1] ?? boxText.split(' ').slice(0, 3).join(' ')
    stepNames.push(name)
    await boxes.nth(i).click()
    const panel = page.getByTestId('operation-editor')
    await panel.waitFor({ timeout: 30000 })
    await settle(page, 400)
    const fig = await stepFigures(panel)
    r.check(`${name}: its box opens its panel`, words(await panel.innerText()).includes(name.replace(/^\d+ /, '')), { screen: fig.said })
    r.check(`${name}: the box shows the panel's cost`, sameAtShown(money(boxText), fig.cost), { screen: money(boxText), hand: fig.cost })
    stepCosts.push(money(boxText))
    const rows = [...(await panel.getByTestId('step-flow').all()), ...(await panel.getByTestId('step-rate').all())]
    const kgs = [], costs = [], bad = []
    for (const row of rows) {
      const t = words(await row.innerText())
      const label = t.split(' ').slice(0, 3).join(' ')
      const c = t.match(/Carbon: ([^]*?)(?= Cost:|$)/)?.[1] ?? ''
      const $ = t.match(/Cost: ([^]*?)(?= Factor:| Price:| Amount:| From its place|$)/)?.[1] ?? t.match(/(\d[\d.,]* h x \$[\d.,]+\/h = \$[\d.,]+)/)?.[1] ?? ''
      for (const [what, line, into] of [['carbon', c, kgs], ['cost', $, costs]]) {
        const wk = working(line)
        if (!wk) continue
        if (!productHolds(...wk)) bad.push(`${label} ${what}: ${line}`)
        into.push(wk[2])
      }
    }
    r.check(`${name}: every row reads amount x factor = carbon and amount x price = cost, and holds`, rows.length > 0 && !bad.length, { screen: `${rows.length} rows`, detail: bad.join(' | ') || undefined })
    r.check(`${name}: its rows add to the step (cost)`, costs.length > 0 && addsUp(costs, fig.cost), { screen: `${costs.join(' + ')} vs ${fig.cost}` })
    r.check(`${name}: its rows add to the step (kg)`, kgs.length > 0 && addsUp(kgs, fig.kg), { screen: `${kgs.join(' + ')} vs ${fig.kg}` })
    await panel.getByRole('button', { name: 'Close' }).click()
    await settle(page, 300)
  }
  // The steps add to the product: the product box says "steps $A + site's share $B" over "$C".
  const drawing = words(await page.getByTestId('as-made-drawing').innerText())
  const sum = drawing.match(/steps \$([\d,.]+) \+ site's share \$([\d,.]+)/)
  const head = await productHeader(page, id)
  r.check('product 1: the step boxes add to "steps"', !!sum && addsUp(stepCosts, plain(sum[1])), { screen: sum ? `${stepCosts.join(' + ')} vs ${sum[1]}` : 'no "steps ... + site\'s share" line' })
  r.check('product 1: steps + the site\'s share = the product', !!sum && addsUp([plain(sum[1]), plain(sum[2])], head.cost), { screen: sum ? `${sum[1]} + ${sum[2]} vs ${head.cost}` : null })

  // 3: Enter sends nothing, the row shows it is not saved, and leaving warns.
  await openProduct(page, id)
  let panel = await openStep(page, '10 Machining')
  const before = await stepFigures(panel)
  const AL = /^Aluminium frame stock, amount in/
  const box = panel.getByRole('textbox', { name: AL })
  const was = await box.inputValue()
  await box.fill('0.35')
  w.mark()
  await box.press('Enter')
  await page.waitForTimeout(1500)
  const writes = w.since().filter((e) => e.k === 'save')
  r.check('Enter in an amount sends no save', !writes.length, { detail: writes.map((e) => `${e.method} ${e.url}`).join(' | ') || undefined })
  const dirty = await panel.getByTestId('step-flow').filter({ has: page.getByRole('textbox', { name: AL }) }).getAttribute('data-dirty')
  r.check('the typed row is marked not saved', dirty === 'true', { screen: `data-dirty=${dirty}` })
  // A page that holds a person back cancels beforeunload (preventDefault, or returnValue set, which cancels it too).
  const warns = await page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented })
  r.check('leaving with a typed, unsaved amount warns', warns, { detail: warns ? undefined : 'no beforeunload handler holds the page: a typed amount not put in the draft is lost without a word' })

  // 3 and 4: put in the draft, Save; the step, the product and History move by amount x factor.
  const alRow = panel.getByTestId('step-flow').filter({ has: page.getByRole('textbox', { name: AL }) })
  const factor = working((words(await alRow.innerText()).match(/Carbon: ([^]*?)(?= Cost:|$)/) ?? [])[1])?.[1]
  await panel.getByRole('button', { name: 'Put in the draft' }).first().click()
  const bar = page.getByTestId('draft-bar')
  await bar.waitFor({ timeout: 30000 })
  r.check('the draft bar shows before and after', /Before .* after /.test(words(await bar.innerText())), { screen: words(await bar.innerText()).slice(0, 160) })
  w.mark()
  await bar.getByRole('button', { name: /^Save/ }).click()
  await bar.waitFor({ state: 'detached', timeout: 60000 })
  await settle(page, 1000)
  const savedWord = await page.getByRole('status').filter({ hasText: /Saved/ }).count()
  r.check('Save answers "Saved"', savedWord > 0, { detail: savedWord ? undefined : 'the draft bar goes away and nothing says Saved' })
  panel = await openStep(page, '10 Machining')
  const after = await stepFigures(panel)
  const moved = D(after.kg).minus(D(before.kg))
  const expect = new Decimal('0.05').times(factor ?? 0)
  r.check('the step moved by 0.05 kg x its factor', moved.minus(expect).abs().lte(half(after.kg).times(2)), { screen: `${before.kg} to ${after.kg}`, hand: `+${expect.toFixed(6)}` })
  const head2 = await productHeader(page, id)
  r.check('the product is the hand figure with 0.35 kg', sameAtShown(head2.kg, handAl.products[P1].kg), { screen: head2.kg, hand: handAl.products[P1].kg })
  r.check('the cost did not move (the aluminium has no price)', head2.cost === head.cost, { screen: head2.cost, hand: head.cost })
  await page.getByRole('tab', { name: /^History/ }).click()
  await settle(page, 600)
  const hist = words(await page.getByRole('main').innerText())
  r.check('History holds the save', hist.includes('Aluminium frame stock') && /0\.35/.test(hist), { screen: hist.match(/VERSION[^]*?(?=As worked out|$)/i)?.[0]?.slice(0, 200) })

  // 5: Inventory lists the same inputs and totals by step; an edit there moves the panel the same way (put back).
  await page.getByRole('tab', { name: /^Inventory/ }).click()
  const inv = page.getByTestId('inventory')
  await inv.waitFor({ timeout: 30000 })
  const invStep = words(await inv.getByTestId('inv-step').filter({ hasText: 'Machining' }).first().innerText())
  r.check('Inventory: 10 Machining has the panel\'s totals', sameAtShown(money(invStep), after.cost) && sameAtShown(kg(invStep), after.kg), { screen: invStep, hand: `$${after.cost} · ${after.kg} kg` })
  const invBox = inv.getByRole('textbox', { name: /^Aluminium frame stock, amount in/ })
  await invBox.fill(was)
  w.mark()
  await invBox.press('Enter')
  await page.waitForTimeout(1000)
  r.check('Enter in Inventory sends no save', !w.since().some((e) => e.k === 'save'))
  await inv.getByRole('button', { name: 'Put in the draft' }).first().click()
  await bar.waitFor({ timeout: 30000 })
  await bar.getByRole('button', { name: /^Save/ }).click()
  await bar.waitFor({ state: 'detached', timeout: 60000 })
  await settle(page, 1000)
  await page.getByRole('tab', { name: /^As made/ }).click()
  panel = await openStep(page, '10 Machining')
  const back = await stepFigures(panel)
  r.check('the Inventory edit moved the panel back the same way', back.kg === before.kg && back.cost === before.cost, { screen: `${back.cost}, ${back.kg}`, hand: `${before.cost}, ${before.kg}` })
  const head3 = await productHeader(page, id)
  r.check('the product is back at the first hand figure', sameAtShown(head3.kg, hand0.products[P1].kg) && sameAtShown(head3.cost, hand0.products[P1].costExact), { screen: `${head3.cost}, ${head3.kg}`, hand: `${hand0.products[P1].costExact}, ${hand0.products[P1].kg}` })

  // Waste as a step driver (item 3) is P4's last journey (p4-waste.mjs): it drops the plant's manifests, so it runs once
  // the other checks have read the plant as their hand work has it.
}

export { wasteLast as last } from './p4-waste.mjs'
