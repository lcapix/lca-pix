// P3 (doc 17 §3): one edit moves the same number on Products, the product page, the Plant map, Forecast, Plan and the
// customer pack, to the hand script's new figure; put back, every screen returns to the first figure exactly.
//
// Two edits, by the two paths a figure is fed: Machining's practical capacity on the Plant map (45,697 h to 40,000 h,
// which moves the capacity rate and so the cost), and product 1's aluminium in its step panel (0.30 kg to 0.35 kg, which
// moves the carbon). The plan named Machining's machine power, 43.4 to 50 kWh an hour; at CC0015 that edit moves no
// product figure (the rest shrinks by exactly what the steps gain, shared by the same machine hours), so it would prove
// nothing here. The hand script with each edit (hand/edit-hand.py) gives the new figures.
import Decimal from 'decimal.js'
import { go, said, settle, words } from '../lib/browser.mjs'
import { cc0015Hand, P1 } from '../lib/hand.mjs'
import { sameAtShown } from '../lib/figures.mjs'
import { cell, figure, productHeader, tableWith } from '../lib/screen.mjs'
import { pickPlace } from '../setup/cc0015.mjs'

const D = (s) => new Decimal(String(s).replace(/[$,]/g, ''))
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Every screen's figures for each product, as shown. */
async function readAll(page, base) {
  const out = {}
  for (const name of Object.keys(base.id)) out[name] = {}
  await go(page, '/w/products')
  await page.getByText(/^\d+ products?$/).first().waitFor({ timeout: 60000 })
  for (const row of await tableWith(page, 'Product', 'Cost', 'kg CO2e')) {
    const o = out[cell(row, 'Product')]
    if (o) Object.assign(o, { 'Products, cost': figure(cell(row, 'Cost')), 'Products, kg': figure(cell(row, 'kg CO2e')) })
  }
  for (const [name, id] of Object.entries(base.id)) {
    const h = await productHeader(page, id)
    Object.assign(out[name], { 'its page, cost': h.cost, 'its page, kg': h.kg })
  }
  // The map's product card: the year, carbon then cost.
  await go(page, '/w/site/plant')
  const map = page.getByTestId('plant-map')
  await map.waitFor({ timeout: 60000 })
  await settle(page, 1000)
  for (const mode of ['Carbon', 'Cost']) {
    await map.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: mode, exact: true }).click()
    await settle(page, 600)
    for (const name of Object.keys(base.id)) {
      const t = words(await map.getByTestId('plant-product').filter({ hasText: name }).first().innerText())
      out[name][`Plant map, the year's ${mode === 'Carbon' ? 'kg' : 'cost'}`] = figure(t.slice(t.indexOf(name) + name.length))
    }
  }
  await go(page, '/w/forecast')
  await settle(page, 1500)
  const fc = await tableWith(page, 'Year', 'Product', '$ a piece', 'kg CO2e a piece')
  const first = Math.min(...fc.map((x) => Number(cell(x, 'Year'))))
  for (const x of fc.filter((x) => Number(cell(x, 'Year')) === first)) {
    const o = out[cell(x, 'Product')]
    if (o) Object.assign(o, { 'Forecast, first year, cost': figure(cell(x, '$ a piece')), 'Forecast, first year, kg': figure(cell(x, 'kg CO2e a piece')) })
  }
  await go(page, '/w/plan')
  await settle(page, 1500)
  const cuts = await tableWith(page, 'Cut', 'Product (kg per unit made)')
  for (const name of Object.keys(base.id)) {
    const before = cuts.map((c) => cell(c, 'Product (kg per unit made)').match(new RegExp(`${esc(name)}: ([\\d.,]+) to`))?.[1]).filter(Boolean)
    // Every cut names the same "before": the product as Products gives it.
    out[name]['Plan, each cut\'s before, kg'] = before.length && before.every((b) => b === before[0]) ? before[0].replace(/,/g, '') : before.length ? `differs: ${before.join(', ')}` : null
  }
  await go(page, '/w/reports')
  await settle(page, 1500)
  const pack = await page.getByRole('main').innerText()
  for (const name of Object.keys(base.id)) {
    out[name]['the customer pack, kg'] = pack.match(new RegExp(`from ${esc(name)} = [\\s\\S]*?its whole footprint on Products is ([\\d.]+) kg CO2e a piece`))?.[1] ?? null
  }
  return out
}

/** Each figure against the hand work; the map's year figures against the hand figure times the units made. */
function compare(r, label, shown, hand, units) {
  for (const [name, o] of Object.entries(shown)) {
    const h = hand.products[name]
    for (const [where, v] of Object.entries(o)) {
      const isKg = /kg$/.test(where)
      const want = isKg ? h.kg : h.costExact
      if (/the year's/.test(where)) {
        // Units x the hand figure; the hand figure carries 6 places, so the year may differ by units x half a millionth.
        const exp = D(want).times(units[name])
        const slack = new Decimal(units[name]).times('0.0000005').plus(isKg ? '0.05' : '0.005')
        r.check(`${label}: ${name}, ${where}`, v != null && D(v).minus(exp).abs().lte(slack), { screen: v ?? 'not shown', hand: `${exp.toFixed(isKg ? 1 : 2)} (${want} x ${units[name]})` })
      } else {
        r.check(`${label}: ${name}, ${where}`, sameAtShown(v, want), { screen: v ?? 'not shown', hand: want })
      }
    }
  }
}

async function capacity(page, place, hours, source) {
  await go(page, '/w/site/plant')
  await page.getByTestId('plant-places').waitFor({ timeout: 60000 })
  await settle(page, 800)
  await pickPlace(page, place)
  const box = page.getByTestId('place-capacity')
  const was = { hours: await box.getByRole('textbox', { name: 'Practical capacity, h a year' }).inputValue(), source: await box.getByRole('textbox', { name: 'Where it comes from' }).inputValue() }
  await box.getByRole('textbox', { name: 'Practical capacity, h a year' }).fill(hours)
  await box.getByRole('textbox', { name: 'Where it comes from' }).fill(source ?? was.source)
  await box.getByRole('button', { name: 'Save capacity' }).click()
  await said(page, `${place}'s practical capacity is ${hours} h a year.`)
  await settle(page, 1200)
  return was
}

async function stepAmount(page, base, product, step, input, value) {
  await go(page, `/w/products/${encodeURIComponent(base.id[product])}`)
  await page.getByTestId('as-made-drawing').waitFor({ timeout: 60000 })
  await page.getByTestId('as-made-step').filter({ hasText: step }).first().click()
  const panel = page.getByTestId('operation-editor')
  await panel.waitFor({ timeout: 30000 })
  const box = panel.getByRole('textbox', { name: new RegExp(`^${esc(input)}, amount in`) })
  const was = await box.inputValue()
  await box.fill(value)
  await panel.getByRole('button', { name: 'Put in the draft' }).first().click()
  const bar = page.getByTestId('draft-bar')
  await bar.waitFor({ timeout: 30000 })
  await bar.getByRole('button', { name: /^Save/ }).click()
  await bar.waitFor({ state: 'detached', timeout: 60000 })
  await settle(page, 1200)
  return was
}

export default async function p3({ page, r, base }) {
  const hand0 = cc0015Hand()
  const units = { 'Aerospace filtration, product 1': 45600, 'Aerospace filtration, product 2': 30400 }

  // Plan shows each product's figure only beside a cut: the plant's own recommendations, put in by its button.
  await go(page, '/w/plan')
  const put = page.getByRole('button', { name: 'Put them in the plan' })
  if (await put.count()) {
    await put.click()
    await page.getByText(/cuts from .* are in the plan/).first().waitFor({ timeout: 60000 })
    r.log('Plan: the plant\'s recommended cuts put in by "Put them in the plan"')
  }

  const before = await readAll(page, base)
  compare(r, 'before', before, hand0, units)

  // Edit 1: Machining's practical capacity, on the Plant map.
  const cap = cc0015Hand({ mach_cap: '40000' })
  const was = await capacity(page, 'Machining', '40000', 'promise check P3: a test figure, put back after')
  r.log(`Plant map: Machining's practical capacity ${was.hours} h to 40000 h, Save capacity`)
  compare(r, 'Machining at 40,000 h', await readAll(page, base), cap, units)
  await capacity(page, 'Machining', was.hours, was.source)
  r.log(`Plant map: Machining put back to ${was.hours} h ("${was.source}")`)
  const back1 = await readAll(page, base)
  for (const [name, o] of Object.entries(back1)) for (const [where, v] of Object.entries(o)) r.check(`put back from 40,000 h: ${name}, ${where} is the first figure exactly`, v === before[name][where], { screen: v, hand: before[name][where] })

  // Edit 2: product 1's aluminium, in its step panel, saved.
  const al = cc0015Hand({ al: '0.35' })
  const wasAl = await stepAmount(page, base, P1, '10 Machining', 'Aluminium frame stock', '0.35')
  r.log(`step panel: ${P1}, 10 Machining, Aluminium frame stock ${wasAl} kg to 0.35 kg, Put in the draft, Save`)
  compare(r, 'aluminium at 0.35 kg', await readAll(page, base), al, units)
  await stepAmount(page, base, P1, '10 Machining', 'Aluminium frame stock', wasAl)
  r.log(`step panel: aluminium put back to ${wasAl} kg, saved`)
  const back2 = await readAll(page, base)
  for (const [name, o] of Object.entries(back2)) for (const [where, v] of Object.entries(o)) r.check(`put back from 0.35 kg: ${name}, ${where} is the first figure exactly`, v === before[name][where], { screen: v, hand: before[name][where] })
}
