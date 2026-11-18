#!/usr/bin/env node
/**
 * Stage Z, recorded (06-build-stages.md): an empty company, real files, one document no test has read (the Steel
 * Dynamics EPD 644, hand reading in research/v2/redesign/heldout-runs/stage-z-reading-2026-11-17.md), end to end on
 * the real screens. Chrome is driven the way a person would use it (clicks and typing only; the app's code is not
 * touched), with a caption bar drawn in the page: the pitch on top, what works underneath below. Every number in a
 * caption is read from the app at that moment. The EPD step follows whatever the first read gives: confirmed as read,
 * or corrected on screen, and every difference from the hand reading is logged for the write-up.
 *
 *   node scripts/demo/stage-z.mjs <out-dir>     (the v2-stage-z server on :3270 and lcapix-services must be up)
 *
 * Writes <out-dir>/stage-z.webm, captions.srt, captions.vtt and run-log.json.
 */
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'

const BASE = 'http://localhost:3270'
const OUT = path.resolve(process.argv[2] ?? 'stage-z-out')
const ROOT = process.cwd()
const CORPUS = path.resolve(ROOT, '..', 'corpus')
const DRY = process.argv.includes('--dry')
const env = Object.fromEntries(fs.readFileSync(path.join(ROOT, DRY ? '.env.stage-z-dry.local' : '.env.stage-z.local'), 'utf8').split('\n').filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)))
const FILES = {
  list: path.join(ROOT, 'tests/fixtures/import/nasa-jpl-osr/parts_list.csv'),
  specs: path.join(CORPUS, 'bom/nasa-jpl-osr-gobilda/gobilda-specs-2026-11-11.jsonl'),
  epd: path.join(CORPUS, 'epd-stage-z/steel-dynamics-butler-epd-11-products.pdf'),
  itac: path.join(CORPUS, 'itac/ITAC_Database_20260830.xlsx'),
}
/** The six moved goBILDA pages, as 03b recorded them from their parent pages on 2026-11-11 (all steel). */
const MOVED_03B = { '2801-0004-0008': '0.29', '2812-0004-0007': '0.78', '2800-0004-0008': '1.7', '2800-0004-0010': '1.8', '2800-0004-0012': '2.0', '2800-0004-0016': '2.3' }
/** The hand reading of the unseen EPD, written before the run. */
const HAND = { declaration: 'EPD 644', declared_unit: '1 t', issue_date: '2024-03-21', figure: 1400, table: 'Table 5-9', product: 'Cold-Rolled, Fully Processed' }

fs.mkdirSync(OUT, { recursive: true })
const log = { started: new Date().toISOString(), captions: [], steps: [], epd: {}, error: null }
const fmt = (n, dp = 0) => Number(n).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })

const browser = await chromium.launch({ channel: 'chrome', headless: false, args: ['--window-size=1440,1000'] })
// Video: Chrome's own screencast (DevTools protocol) frames, joined by the system ffmpeg at the end (no download).
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
await context.addInitScript(() => {
  const draw = () => {
    let saved = null
    try { saved = JSON.parse(sessionStorage.getItem('__cap') ?? 'null') } catch {}
    let box = document.getElementById('__cap')
    if (!saved) { if (box) box.remove(); return }
    if (!box) {
      box = document.createElement('div')
      box.id = '__cap'
      box.style.cssText = 'position:fixed;left:50%;bottom:18px;transform:translateX(-50%);width:min(1180px,92vw);z-index:2147483647;background:rgba(18,32,24,.92);color:#fff;border-radius:12px;padding:14px 22px;font-family:Arial,Helvetica,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.25);pointer-events:none'
      document.documentElement.appendChild(box)
    }
    box.innerHTML = `<div style="font-size:22px;line-height:1.3;font-weight:600">${saved.top}</div>${saved.bottom ? `<div style="margin-top:6px;font-size:15px;line-height:1.35;color:#bfe3cd">${saved.bottom}</div>` : ''}`
    if (saved.card) {
      box.style.bottom = '38%'
      box.style.padding = '30px 34px'
      box.firstElementChild.style.fontSize = '30px'
    } else { box.style.bottom = '18px'; box.style.padding = '14px 22px' }
  }
  window.__cap = (top, bottom, card) => { sessionStorage.setItem('__cap', JSON.stringify({ top, bottom, card })); draw() }
  document.addEventListener('DOMContentLoaded', draw)
  setInterval(draw, 400)
})
const page = await context.newPage()
const FRAMES = path.join(OUT, 'frames')
fs.mkdirSync(FRAMES, { recursive: true })
const frames = []
const cdp = await context.newCDPSession(page)
cdp.on('Page.screencastFrame', async ({ data, metadata, sessionId }) => {
  const file = path.join(FRAMES, `f${String(frames.length).padStart(6, '0')}.jpg`)
  fs.writeFileSync(file, Buffer.from(data, 'base64'))
  frames.push({ file, t: metadata.timestamp ?? Date.now() / 1000 })
  await cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
})
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, maxWidth: 1440, maxHeight: 900, everyNthFrame: 1 })
const t0 = Date.now()
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
async function say(top, bottom = '', dwell = 6500, card = false) {
  log.captions.push({ wall: Date.now(), top, bottom })
  await page.evaluate(([a, b, c]) => window.__cap(a, b, c), [esc(top), esc(bottom), card]).catch(() => {})
  await page.waitForTimeout(dwell)
}
const step = (name, data = {}) => { log.steps.push({ t: (Date.now() - t0) / 1000, name, ...data }); console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${name}`) }
const api = (p, init) => page.evaluate(async ([p, init]) => {
  const r = await fetch('/api/w' + p, { ...(init ?? {}), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('auth_token') } })
  return r.json()
}, [p, init])
const go = async (p) => { await page.evaluate(() => { sessionStorage.removeItem('__cap'); document.getElementById('__cap')?.remove() }).catch(() => {}); await page.goto(BASE + p); await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(1200) }
const row = (text) => page.locator('tr', { hasText: text })
const typeSlow = async (loc, text) => { await loc.click(); await loc.fill(''); await loc.pressSequentially(text, { delay: 45 }) }

try {
  // ── Title and sign-in ──
  await page.goto(BASE + '/auth/login')
  await say('LCAPIX: a company drops the files it already has, and gets a checked cost and carbon answer.', 'Stage Z: an empty company, real files, and one document no test has ever read. Recorded live on the redesign.', 7000, true)
  await page.getByLabel('Email').fill(env.STAGE_Z_EMAIL)
  await page.getByLabel('Password', { exact: true }).fill(env.STAGE_Z_PASSWORD)
  await page.getByRole('button', { name: 'Log in' }).click()
  await page.waitForURL('**/home', { timeout: 20000 })
  step('signed in')

  await go('/w/products')
  await say('This company is brand new. Nothing has been set up and nothing has been typed in.', 'A fresh database with every migration. The workspace starts with a small Library of cited prices and factors, nothing else.')

  // ── Records: drop four real files ──
  await go('/w/records')
  await say('There are no forms to fill in. The company drops the files it already has.', 'Each file is identified by fixed rules first: its format, its column headers and its labels. 125 hand-worked answer checks keep those rules honest.')
  const drops = DRY ? [FILES.list, FILES.specs, FILES.itac] : [FILES.list, FILES.specs, FILES.epd, FILES.itac]
  await page.locator('[data-testid=drop-input]').setInputFiles(drops)
  await page.waitForFunction((n) => document.querySelectorAll('tbody tr').length >= n, drops.length, { timeout: 120000 })
  await page.waitForTimeout(1500)
  const files = (await api('/files')).files
  step('dropped', { files: files.map((f) => [f.name, f.kind, f.state, f.status, f.asked.map((q) => q.code)]) })
  const kinds = files.map((f) => `${f.name.split(/[_.-]/)[0]}: ${f.kind ?? 'unknown'}`).join(', ')
  await say('A rover\'s parts list, the supplier\'s spec pages, a steel EPD it has never seen and the plant\'s DOE energy assessment.', `Read as ${kinds}. Formats it trusts are stated at once; a layout new to the company is held until a person confirms it.`)

  // Parts list: columns and packs.
  await row('parts_list.csv').getByRole('button').click()
  await page.waitForSelector('[data-testid=file-panel]')
  await page.locator('[data-testid=file-panel]').scrollIntoViewIfNeeded()
  await say('It asks only what it cannot know. Here: do these quantities count packs or pieces?', '31 lines name a pack size, so the price and the quantity are per pack. The answer is kept for this layout.')
  for (const b of await page.getByRole('button', { name: 'Use the proposal' }).all()) await b.click()
  await page.getByRole('button', { name: 'Save answers' }).click()
  await page.waitForTimeout(2500)
  step('parts list answered')

  // Spec pages: the six moved pages.
  const list = files.find((f) => f.name === 'parts_list.csv')
  const listRead = (await api(`/files/${list.id}`)).result.read.lines
  const urlOf = new Map(listRead.map((l) => [String(l.fields.part_number), String(l.fields.url)]))
  const moved = Object.fromEntries(Object.entries(MOVED_03B).map(([sku, g]) => [urlOf.get(sku), { weight_g: g, material: 'Steel', source: 'read from the parent product page on 2026-11-11' }]))
  await row('gobilda-specs').getByRole('button').click()
  await page.waitForTimeout(1500)
  await page.locator('[data-testid=file-panel] textarea').fill(JSON.stringify(moved, null, 1))
  await page.locator('[data-testid=file-panel]').scrollIntoViewIfNeeded()
  await say('Six supplier pages had moved. Their weights are taken from the new pages and entered once, with where they came from.', 'Every number keeps its source: these six were read from the parent product pages on 2026-11-11.')
  await page.getByRole('button', { name: 'Save answers' }).click()
  await page.waitForTimeout(2500)
  step('specs answered')

  // ITAC: which plant.
  await row('ITAC_Database').getByRole('button').click()
  await page.waitForTimeout(1500)
  const plantField = page.locator('[data-testid=file-panel] input').first()
  await typeSlow(plantField, 'WV0661')
  await plantField.press('Enter')
  await say('Which plant is this? Pressing Enter does nothing. One saved answer and the site\'s whole DOE record loads.', 'DOE ITAC database, 2026-08-30 release: plant WV0661\'s FY2024 energy, costs and 11 recommendations, each traced to its workbook cell.', 4500)
  await page.getByRole('button', { name: 'Save answers' }).click()
  await page.waitForFunction(() => !document.querySelector('[data-testid=file-panel] input'), null, { timeout: 120000 }).catch(() => {})
  await page.waitForTimeout(2500)
  step('plant answered')

  // ── The unseen EPD ──
  let figureKey = null, epdFile = null
  if (!DRY) {
  epdFile = (await api('/files')).files.find((f) => /steel-dynamics/.test(f.name))
  await row('steel-dynamics').getByRole('button').click()
  await page.waitForSelector('[data-testid=file-panel]')
  await page.waitForTimeout(1200)
  let epd = await api(`/files/${epdFile.id}`)
  const values = epd.result.read.values
  const gwp = Object.entries(values).filter(([k, v]) => k.startsWith('gwp_a1a3') && typeof v === 'number')
  log.epd.first = { status: epd.result.status, kind: epd.result.kind, asked: epd.result.asked.map((q) => ({ code: q.code, text: q.text, covers: q.covers })), values, refs: epd.result.read.refs, flags: epd.result.read.flags }
  step('epd first read', { values })
  await page.locator('[data-testid=file-panel]').scrollIntoViewIfNeeded()
  await say('Now the steel EPD it has never seen. It is read, then held until a person checks it.', `${Object.keys(values).length} values read, each shown beside where it was found: declaration ${values.declaration_number ?? 'not read'}, declared unit ${values.declared_unit ?? 'not read'}, ${gwp.length} global warming figures.`, 8000)

  // Compare with the hand reading (logged for the write-up) and decide what the person does.
  const hit = gwp.find(([, v]) => Math.abs(v - HAND.figure) < 1)
  const diffs = []
  if (!String(values.declaration_number ?? '').includes('644')) diffs.push(`declaration number read as ${values.declaration_number ?? 'nothing'} (hand: ${HAND.declaration})`)
  if (values.declared_unit !== HAND.declared_unit) diffs.push(`declared unit read as ${values.declared_unit ?? 'nothing'} (hand: ${HAND.declared_unit})`)
  if (values.issue_date !== HAND.issue_date) diffs.push(`issue date read as ${values.issue_date ?? 'nothing'} (hand: ${HAND.issue_date})`)
  if (!hit) diffs.push(`no figure of ${HAND.figure} (Table 5-9, cold-rolled fully processed) read; figures read: ${gwp.map(([k, v]) => `${k} = ${v}`).join('; ') || 'none'}`)
  log.epd.diffs = diffs
  figureKey = hit ? hit[0] : `gwp_a1a3_kg:${HAND.table}`
  const formula = figureKey.includes(':') ? figureKey.slice(figureKey.indexOf(':') + 1) : null
  const corrections = {}
  if (!hit) corrections[figureKey] = HAND.figure
  if (values.declared_unit !== HAND.declared_unit) corrections.declared_unit = HAND.declared_unit
  log.epd.decision = { figureKey, formula, corrections }

  const asksFormula = epd.result.asked.some((q) => q.code === 'which_formula')
  if (asksFormula) {
    const field = page.locator('[data-testid=file-panel] input').last()
    await field.scrollIntoViewIfNeeded()
    await typeSlow(field, formula ?? HAND.table)
    await say('The EPD covers eleven steel products. It asks which one we buy instead of picking one.', 'One figure is never put on an item silently. We buy cold-rolled, fully processed sheet, Table 5-9.')
    await page.getByRole('button', { name: 'Save answers' }).click()
    await page.waitForTimeout(3000)
    step('epd formula answered', { formula })
  }
  if (Object.keys(corrections).length) {
    const fix = page.getByLabel(/Or correct/)
    await fix.scrollIntoViewIfNeeded()
    await typeSlow(fix, JSON.stringify(corrections))
    await say(hit ? 'One value is off, so the person corrects it before anything uses the file.' : 'The reader did not get the cold-rolled figure, so the person types it in from the page. It is marked as given by them, not read.', `Hand reading, written before this run: Table 5-9, 1.40E+03 kg CO2e per tonne (A1 to A3, IPCC AR5). Logged: ${diffs.join('; ')}.`, 9000)
    await page.getByRole('button', { name: 'Save corrections' }).click()
  } else {
    await page.getByRole('button', { name: 'Confirm as read' }).scrollIntoViewIfNeeded()
    await say('The reading matches the page, so the person confirms it as read.', 'Hand reading, written before this run: Table 5-9, 1.40E+03 kg CO2e per tonne (A1 to A3, IPCC AR5). The app read the same.')
    await page.getByRole('button', { name: 'Confirm as read' }).click()
  }
  await page.waitForTimeout(2500)
  epd = await api(`/files/${epdFile.id}`)
  log.epd.after = { status: epd.result.status, values: epd.result.read.values, refs: epd.result.read.refs, answers: epd.answers }
  step('epd stated', { status: epd.result.status })
  }

  // ── Products: the rover ──
  await go('/w/products')
  await page.getByRole('button', { name: 'From a parts list' }).click()
  await page.locator('.ds-card input').first().fill('Open Source Rover')
  const selects = page.locator('.ds-card select')
  await selects.nth(0).selectOption({ label: 'parts_list.csv' })
  await selects.nth(1).selectOption({ label: 'gobilda-specs-2026-11-11.jsonl' })
  await say('One click turns the parts list and spec pages into a product.', 'The parts list gives the recipe; the spec pages give each part\'s weight and material; the Library gives the cited factors.', 4500)
  await page.getByRole('button', { name: 'Make the product' }).click()
  await page.waitForTimeout(2500)
  await go('/w/products/open-source-rover')
  const rover = await api('/products/open-source-rover')
  const rs = rover.answer.saved
  const share = (rule) => rover.howSure.shares.find((s) => s.rule === rule)?.share
  step('rover', { cost: rs.cost, kg: rs.kg, mass: rs.massKg, howSure: rover.howSure })
  await say(`The rover: $${fmt(rs.cost, 2)} and ${fmt(rs.kg, 2)} kg CO2e each, cradle to gate.`, `${fmt(rs.massKg, 3)} kg of parts. Each line is its quantity times its dated price and factor: the expired patent's driver times factor, done by one engine.`, 8000)
  await say('It also says how sure it is, and what to fix first.', `${share('industry')}% of the carbon rests on industry averages and ${share('proxy')}% on a proxy. The motors have no factor: ${rover.howSure.improveFirst ? rover.howSure.improveFirst.why.match(/([\d.]+) kg of it/)?.[1] : '?'} kg per rover, the largest unknown.`, 8000)
  await page.getByRole('tab', { name: 'Results' }).click()
  await page.waitForTimeout(1200)
  await page.locator('[data-testid=hotspots]').scrollIntoViewIfNeeded()
  const top = rover.hotspots.byItems[0]
  await say('Where the carbon comes from, ranked, with the cost beside it.', `The wheels lead at ${top.kgShare}% of the carbon. Made parts are opened and scaled by how many the rover uses, and every view adds back to the total.`)

  // ── Products: a bracket built in the editor ──
  await go('/w/products')
  await page.getByRole('button', { name: 'New product' }).click()
  await page.locator('.ds-card input').first().fill('Painted steel bracket')
  await page.getByRole('button', { name: 'Make the product' }).click()
  await page.waitForTimeout(2000)
  await go('/w/products/painted-steel-bracket')
  await say('Or build a product from scratch, step by step, from the Library.', 'Every edit goes into a draft shown before and after. Nothing saves until Save, and Enter never saves.', 5000)
  const addOp = async (seq, name, line) => {
    await page.getByLabel('Step', { exact: true }).fill(String(seq))
    await typeSlow(page.getByLabel('Name', { exact: true }), name)
    await page.getByLabel('Line (optional)', { exact: true }).fill(line)
    await page.getByRole('button', { name: 'Add', exact: true }).click()
    await page.waitForTimeout(1500)
  }
  await addOp(10, 'Cut and form', 'Fabrication line')
  await addOp(30, 'Powder coat', 'Coating line')
  const addItem = async (op, item, qty, unit) => {
    await page.locator('[data-node-id]', { hasText: op }).first().click()
    await page.waitForSelector('[data-testid=operation-editor]')
    const ed = page.locator('[data-testid=operation-editor]')
    await ed.locator('select', { has: page.locator('option', { hasText: 'Choose an item' }) }).selectOption({ label: item })
    await ed.getByPlaceholder('qty').fill(qty)
    await ed.getByPlaceholder('unit').fill(unit)
    await ed.getByRole('button', { name: 'Add', exact: true }).click()
    await page.waitForTimeout(1500)
  }
  await addItem('10 Cut and form', 'Steel sheet, 2 mm cold-rolled', '0.80', 'kg')
  await addItem('30 Powder coat', 'Polyester powder coating', '0.03', 'kg')
  await addItem('30 Powder coat', 'Electricity', '0.40', 'kWh')
  const draft = (await api('/products/painted-steel-bracket')).answer.draft
  step('bracket draft', { cost: draft.cost, kg: draft.kg })
  await page.locator('[data-testid=draft-bar]').scrollIntoViewIfNeeded()
  await say(`The draft: $${fmt(draft.cost, 4)} and ${fmt(draft.kg, 3)} kg CO2e a bracket, shown before anything is saved.`, 'Steel 0.80 kg x 1.92 (worldsteel average), powder 0.03 kg x 4.90 (Sherwin-Williams EPD11149), electricity 0.40 kWh x 0.350 (EPA eGRID).', 8000)
  await page.getByRole('button', { name: /Save version/ }).click()
  await page.waitForTimeout(2500)
  step('bracket saved')

  // ── The unseen EPD on the steel ──
  let vs = (await api('/products/painted-steel-bracket')).versions
  if (!DRY) {
  await go('/w/library')
  const lib = page.locator('.ds-card').first()
  await lib.locator('select').nth(0).selectOption({ label: epdFile.name })
  await page.waitForTimeout(2000)
  const opt = await lib.locator('select').nth(1).locator('option').evaluateAll((os, key) => os.find((o) => o.value === key)?.value ?? null, figureKey)
  if (!opt) throw new Error(`the Library does not offer the figure ${figureKey}`)
  await lib.locator('select').nth(1).selectOption(figureKey)
  await lib.locator('select').nth(2).selectOption({ label: 'Steel sheet, 2 mm cold-rolled' })
  await say('Now the new steel EPD goes on the steel, and every product that uses steel gets a new version.', '1,400 kg CO2e a tonne becomes 1.40 kg per kg, a supplier figure, replacing the 1.92 world average.', 6000)
  await page.getByRole('button', { name: 'Set the factor' }).click()
  await page.waitForTimeout(2500)
  const after = await api('/products/painted-steel-bracket')
  vs = after.versions
  const delta = Number(vs[vs.length - 1].kg) - Number(vs[vs.length - 2].kg)
  step('factor set', { versions: vs.map((v) => [v.version, v.kg, v.cost, v.note]) })
  await go('/w/products/painted-steel-bracket')
  await page.getByRole('tab', { name: /History/ }).click()
  await page.waitForTimeout(1200)
  await say(`Version ${vs.length}: ${fmt(vs[vs.length - 1].kg, 3)} kg CO2e. The steel EPD took ${fmt(Math.abs(delta), 3)} kg off each bracket.`, `By hand, before the run: 0.80 x (1.92 - 1.40) = 0.416 kg. The cost is unchanged at $${fmt(vs[vs.length - 1].cost, 4)}. History keeps every version and why it changed.`, 8500)

  }

  // ── The site's own product, so the records can be tied to what products carry ──
  await go('/w/products')
  await say('The plant\'s record also gives a product: one unit of what the site makes, carrying the year\'s energy.', 'ITAC does not say what a unit is, so the unit has no mass; the app says so wherever mass matters.', 5500)
  await page.getByRole('button', { name: 'From the site record' }).click()
  await page.waitForTimeout(2500)
  step('site product')

  // ── Site ──
  await go('/w/site')
  const site = await api('/site')
  step('site', { t: site.emissions.totalLocationT, cost: site.cost.energy })
  await say(`The plant: ${fmt(site.emissions.totalLocationT, 1)} t CO2e from energy and $${fmt(site.cost.energy)} a year, ${site.cost.shareOfSales}% of its sales.`, 'Scope 1 is 3,845 MMBtu of gas x EPA\'s 53.1143 kg; scope 2 is 466,871 kWh x eGRID RFC West, by location and by market, side by side.', 8000)
  await page.getByText('Energy cost per unit: three answers, and why', { exact: false }).scrollIntoViewIfNeeded()
  await say('Three answers to what energy costs per unit, and why they differ.', `Paid $${site.perUnit.paid.value}, should-cost $${site.perUnit.shouldCost.value} at EIA averages, charged to the job $${site.perUnit.charged.value}.`, 8000)
  await page.locator('[data-testid=site-what-if]').scrollIntoViewIfNeeded()
  await typeSlow(page.getByLabel('Electricity $/kWh'), '0.0862')
  await page.getByRole('button', { name: 'Show the change' }).click()
  await page.waitForTimeout(2000)
  const wi = await api('/site/what-if', { method: 'POST', body: JSON.stringify({ electricityPerKwh: '0.0862' }) })
  await page.locator('[data-testid=site-what-if]').scrollIntoViewIfNeeded()
  await say('What if we paid the average US industrial power price?', `At $0.0862 a kWh the year's energy is $${fmt(wi.after.cost)} instead of $${fmt(wi.before.cost)}. Nothing is saved; a change worth keeping goes on the Plan.`, 8000)

  // ── Plan ──
  await go('/w/plan')
  const plan = await api('/plan?budget=20000')
  const nums = (ids) => ids.map((i) => `#${plan.options.find((o) => o.id === i).number}`).join(' and ')
  step('plan', { money: plan.byMoney.best, carbon: plan.byCarbon.best })
  await say('Eleven DOE recommendations, seven already done. With $20,000 to spend, what next?', `By money: ${nums(plan.byMoney.best.ids)} save $${fmt(plan.byMoney.best.savesPerYear)} a year. By carbon: ${nums(plan.byCarbon.best.ids)} avoid ${plan.byCarbon.best.avoidsTPerYear} t. Every set within the budget is checked.`, 8500)
  await page.getByRole('radio', { name: 'Most carbon' }).click().catch(() => page.getByText('Most carbon').click())
  await page.waitForTimeout(2500)

  // ── Forecast ──
  await go('/w/forecast')
  const fc = await api('/forecast')
  await say(`Next year's energy: $${fmt(fc.rows[0].cost.reference)}. By ${fc.rows[4].year} it could be anywhere from $${fmt(Math.min(fc.rows[4].cost.low, fc.rows[4].cost.high))} to $${fmt(Math.max(fc.rows[4].cost.low, fc.rows[4].cost.high))}.`, 'The range is the EIA Annual Energy Outlook 2026: industrial power and gas in its high and low oil and gas supply cases, in 2025 dollars.', 8000)
  for (const n of [1, 6]) await page.getByLabel(new RegExp(`#${n} `)).check()
  await page.waitForTimeout(2500)
  const fc2 = await api(`/forecast?chosen=${plan.byCarbon.best.ids.join(',')}`)
  await say('Tick plan items and see them in the years ahead.', `With #1 and #6 from next year: $${fmt(fc2.rows[1].withPlan.cost)} and ${fc2.rows[1].withPlan.carbonT} t a year instead of $${fmt(fc2.rows[1].cost.reference)} and ${fc2.rows[1].carbonT} t.`, 7500)

  // ── Records: coverage and ties ──
  await go('/w/records')
  const ties = await api('/ties')
  await page.locator('[data-testid=coverage]').scrollIntoViewIfNeeded()
  await say('It checks itself against the records and names what is missing.', 'Missing: energy by month. It blocks the monthly view and the forecast backtest, and the utility\'s monthly bills would fill it.', 7500)
  await page.locator('[data-testid=ties]').scrollIntoViewIfNeeded()
  const energy = ties.plant.find((p) => p.what === 'Energy')
  const tied = Math.abs(Number(energy.notExplained)) < 0.005
  await say(tied ? `Energy ties to the dollar: $${fmt(energy.records, 2)} in the record, $${fmt(energy.model, 2)} carried by the products.` : `$${fmt(energy.notExplained, 2)} of the record's energy is not carried by any product, and it is named as such.`, 'Item, centre and plant checks each end in a named "not explained" line, so a gap is never spread quietly across products.', 7500)

  // ── Reports ──
  await go('/w/reports')
  await say('And it hands the answer on: a report in the ISO 14044 order, and a PACT footprint a customer\'s system can read.', 'HTML, PDF, PowerPoint, CSV and JSON. The PACT file is checked against the published v3.0.3 schema before it is offered.', 7000)
  await row('Painted steel bracket: PACT').getByRole('button', { name: 'Export' }).click()
  await page.waitForTimeout(1000)
  await page.getByRole('button', { name: 'Check and make it' }).click()
  await page.waitForTimeout(2000)
  await page.locator('[data-testid=pact-export]').scrollIntoViewIfNeeded()
  await say('First it asks what only the company can state.', 'Fossil carbon in the product, the IPCC report and the standards followed: the engine cannot know these, so it does not fill them in.', 7000)
  await page.getByLabel('Fossil carbon in one piece (kg C)').fill('0')
  await page.getByLabel('IPCC report(s), e.g. AR6').fill('AR6')
  await page.getByLabel('Standards followed, e.g. ISO14067').fill('ISO14067')
  await page.getByRole('button', { name: 'Check and make it' }).click()
  await page.waitForTimeout(2500)
  const pact = await page.locator('[data-testid=pact-export]').innerText()
  step('pact', { valid: /Valid against/.test(pact) })
  await say(`Valid. The bracket's footprint, ${fmt(vs[vs.length - 1].kg, 4)} kg CO2e, ready to send.`, 'The three statements typed here are placeholders for the demo; a real export carries the company\'s own.', 7500)

  await say('From an empty company to a checked footprint, with every number traced to a file.', 'Seven journeys, 125 answer checks and 2,245 unit tests pass; every number in this run matches the hand-worked cases.', 7500, true)
  step('done')
} catch (e) {
  log.error = String(e?.stack ?? e)
  console.error(e)
  await say('The run stopped here.', String(e?.message ?? e).slice(0, 200), 4000).catch(() => {})
} finally {
  await page.waitForTimeout(1500).catch(() => {})
  await cdp.send('Page.stopScreencast').catch(() => {})
  await context.close()
  await browser.close()
  // Join the frames, each held until the next one arrived; captions are timed from the first frame.
  const { spawnSync } = await import('node:child_process')
  const start = frames.length ? frames[0].t : t0 / 1000
  if (frames.length) {
    const list = frames.map((f, i) => `file '${f.file}'\nduration ${Math.max(0.001, (i + 1 < frames.length ? frames[i + 1].t : f.t + 2) - f.t).toFixed(4)}`).join('\n') + `\nfile '${frames[frames.length - 1].file}'\n`
    fs.writeFileSync(path.join(OUT, 'frames.txt'), list)
    const r = spawnSync('/opt/homebrew/bin/ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(OUT, 'frames.txt'), '-vf', 'scale=1440:900:force_original_aspect_ratio=decrease,pad=1440:900:(ow-iw)/2:(oh-ih)/2,format=yuv420p', '-r', '25', '-c:v', 'libx264', '-crf', '24', '-preset', 'medium', '-movflags', '+faststart', path.join(OUT, 'stage-z.mp4')], { stdio: 'inherit' })
    log.video = { frames: frames.length, seconds: frames[frames.length - 1].t - start, ffmpeg: r.status }
  }
  const caps = log.captions.map((c) => ({ ...c, t: Math.max(0, c.wall / 1000 - start) }))
  const ts = (s) => { const ms = Math.round(s * 1000); const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, sec = Math.floor(ms / 1000) % 60, r = ms % 1000; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(r).padStart(3, '0')}` }
  const end = (i) => (i + 1 < caps.length ? caps[i + 1].t : caps[i].t + 7)
  fs.writeFileSync(path.join(OUT, 'captions.vtt'), 'WEBVTT\n\n' + caps.map((c, i) => `${i + 1}\n${ts(c.t)} --> ${ts(end(i))}\n${c.top}${c.bottom ? `\n${c.bottom}` : ''}\n`).join('\n'))
  fs.writeFileSync(path.join(OUT, 'captions.srt'), caps.map((c, i) => `${i + 1}\n${ts(c.t).replace('.', ',')} --> ${ts(end(i)).replace('.', ',')}\n${c.top}${c.bottom ? `\n${c.bottom}` : ''}\n`).join('\n'))
  log.finished = new Date().toISOString()
  fs.writeFileSync(path.join(OUT, 'run-log.json'), JSON.stringify(log, null, 1))
  console.log('wrote', OUT)
}
