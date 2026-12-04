#!/usr/bin/env node
/**
 * Stage Z again, on the look build (2026-12-03): the 18 Nov run's four files (scripts/demo/stage-z.mjs, kept as the
 * record of that run) put through a fresh empty company on the current screens, recorded the same way (Chrome's own
 * screencast frames joined by the system ffmpeg; scripts/demo/recorder.mjs). The EPD was read on 18 Nov, so this is a
 * re-run of known files, not a test on an unseen one; the captions say so.
 *
 * Chrome is driven as a person uses it (clicks and typing only); every number in a caption is read from the app at that
 * moment. The sign-up happens before the recording (a new company, its sign-in kept in the gitignored
 * .env.uat-companies.local, never printed); the recording starts at the log-in.
 *
 *   UAT_BASE=http://localhost:3289 node scripts/demo/stage-z-look.mjs --prefix STAGEZ_LOOK_REC --new --out <dir>
 *   ... --prefix STAGEZ_LOOK_DRY --from rover     (go on with a company that already has the earlier steps done)
 *
 * Writes <out>/stage-z.mp4, captions.vtt, captions.srt, run-log.json and stills/*.jpg.
 */
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { startRecording } from './recorder.mjs'
import { arg, has, cred, newCred, newPage, signUp, BASE, CORPUS, ROOT } from '../uat/lib.mjs'

const PREFIX = arg('prefix')
const OUT = path.resolve(arg('out', 'stage-z-look-out'))
const FROM = arg('from', 'start')
if (!PREFIX) throw new Error('--prefix')
const ORDER = ['start', 'records', 'rover', 'bracket', 'factor', 'siteproduct', 'site', 'plan', 'forecast', 'ties', 'reports']
if (!ORDER.includes(FROM)) throw new Error(`--from one of ${ORDER.join(', ')}`)
const runs = (s) => ORDER.indexOf(s) >= ORDER.indexOf(FROM)

const FILES = {
  list: path.join(ROOT, 'tests/fixtures/import/nasa-jpl-osr/parts_list.csv'),
  specs: path.join(CORPUS, 'bom/nasa-jpl-osr-gobilda/gobilda-specs-2026-11-11.jsonl'),
  epd: path.join(CORPUS, 'epd-stage-z/steel-dynamics-butler-epd-11-products.pdf'),
  itac: path.join(CORPUS, 'itac/ITAC_Database_20260830.xlsx'),
}
/** The six moved goBILDA pages, as 03b recorded them from their parent pages on 2026-11-11 (all steel). */
const MOVED_03B = { '2801-0004-0008': '0.29', '2812-0004-0007': '0.78', '2800-0004-0008': '1.7', '2800-0004-0010': '1.8', '2800-0004-0012': '2.0', '2800-0004-0016': '2.3' }
/** The hand reading of the EPD, written before the 18 Nov run. */
const HAND = { declaration: 'EPD644', declared_unit: '1 t', issue_date: '2024-03-21', figure: 1400, table: 'Table 5-9' }
const SITE = { name: 'WV0661', state: 'West Virginia', region: 'RFCW' }
const PLANT = 'WV0661'

fs.mkdirSync(OUT, { recursive: true })
const STILLS = path.join(OUT, 'stills')
fs.mkdirSync(STILLS, { recursive: true })
const log = { started: new Date().toISOString(), base: BASE, prefix: PREFIX, from: FROM, steps: [], epd: {}, notes: [], error: null }
const fmt = (n, dp = 0) => Number(n).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })

// ── The company: signed up before the recording, in its own browser context ──
const browser = await chromium.launch({ channel: 'chrome', headless: !has('headed') })
let c
if (has('new')) {
  c = newCred(PREFIX)
  const { context: sc, page: sp } = await newPage(browser)
  await signUp(sp, { name: 'Stage Z', company: `Stage Z plant ${PLANT}` }, c)
  await sc.close()
  log.notes.push('signed up a new company before the recording')
} else {
  c = cred(PREFIX)
}

const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
// Nothing leaves the machine: a request to another site is refused, not followed.
await context.route((url) => !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url.href) && !url.href.startsWith('data:') && !url.href.startsWith('blob:'), (route) => route.abort('blockedbyclient'))
const rec = await startRecording(context, OUT)
const page = rec.page
page.setDefaultTimeout(45000)
const t0 = Date.now()
let shotN = 0
const still = async (name) => { await page.screenshot({ path: path.join(STILLS, `${String(Math.round((Date.now() - t0) / 1000)).padStart(3, '0')}-${String(++shotN).padStart(2, '0')}-${name}.jpg`), type: 'jpeg', quality: 80 }).catch(() => {}) }
const say = async (top, bottom = '', dwell = 6500, card = false, shot = null) => { const p = rec.say(top, bottom, dwell, card); if (shot) { await page.waitForTimeout(900); await still(shot) } await p }
const step = (name, data = {}) => { log.steps.push({ t: Number(((Date.now() - t0) / 1000).toFixed(1)), name, ...data }); console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${name}`) }
const api = (p, init) => page.evaluate(async ([p, init]) => {
  const r = await fetch('/api/w' + p, { ...(init ?? {}), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('auth_token') } })
  return r.json()
}, [p, init])
const settle = async (ms = 1200) => { await page.waitForLoadState('domcontentloaded', { timeout: 60000 }).catch(() => {}); await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {}); await page.waitForTimeout(ms) }
const go = async (p) => { await rec.clear(); await page.goto(BASE + p, { timeout: 120000 }); await settle() }
const row = (text) => page.locator('tr', { hasText: text })
const panel = () => page.locator('[data-testid=file-panel]')
/** The caption bar sits at the bottom of the screen: what is being shown goes to the middle, above it. */
const center = async (loc) => { await loc.first().evaluate((e) => e.scrollIntoView({ block: 'center' })).catch(() => {}); await page.waitForTimeout(300) }
const typeSlow = async (loc, text) => { await loc.click(); await loc.fill(''); await loc.pressSequentially(text, { delay: 45 }) }
const openFile = async (text) => {
  await row(text).getByRole('button', { name: /^(Answer|Go on|Open)$/ }).click()
  await panel().waitFor({ timeout: 60000 })
  await page.waitForTimeout(1200)
  await center(panel().locator('p').first())
}

try {
  // ── Title and sign-in ──
  await page.goto(BASE + '/auth/login')
  await settle(500)
  await say('LCAPIX: a plant drops the files it already has, and gets a checked cost and carbon answer.', 'Stage Z again, 4 December 2026: the 18 November files, a new empty company, the current screens. Recorded live.', 7000, true, 'title')
  await page.getByRole('textbox', { name: 'Email' }).fill(c.email)
  await page.getByRole('textbox', { name: 'Password' }).fill(c.password)
  await page.getByRole('button', { name: 'Log in' }).click()
  await page.waitForURL(/\/w(\/|$)/, { timeout: 60000 })
  await settle(1500)
  step('signed in')

  if (runs('start')) {
    // ── The site comes first ──
    const where = page.getByRole('region', { name: 'Where is your site?' })
    await where.waitFor({ timeout: 120000 })
    await say('This company is brand new: nothing set up, nothing typed in. The first question is where the plant is.', 'Electricity is counted at its grid region\'s carbon factor, so the region comes before any bill.', 6000, false, 'site-question')
    await typeSlow(where.getByLabel('Site name'), SITE.name)
    await where.getByLabel('State').selectOption({ label: SITE.state })
    await page.waitForTimeout(500)
    await where.getByLabel('Grid region').selectOption(SITE.region)
    await page.waitForTimeout(800)
    await where.getByRole('button', { name: 'Save the site' }).click()
    await where.waitFor({ state: 'detached', timeout: 60000 })
    await settle(1000)
    step('site saved', SITE)

    // ── Records: drop the four files ──
    await go('/w/records')
    await say('There are no forms to fill in. The plant drops the files it already has.', 'Each file is identified by fixed rules first: its format, its column headers and its labels.', 5500)
    const drops = [FILES.list, FILES.specs, FILES.epd, FILES.itac]
    const { seconds: readSeconds } = await rec.wait(async () => {
      await page.locator('[data-testid=drop-input]').setInputFiles(drops)
      await page.waitForFunction((names) => names.every((n) => [...document.querySelectorAll('tbody tr')].some((tr) => tr.textContent.includes(n))), drops.map((f) => path.basename(f)), { timeout: 300000 })
      await settle(1500)
    })
    const files = (await api('/files')).files
    step('dropped', { seconds: Number(readSeconds.toFixed(1)), files: files.map((f) => [f.name, f.kind, f.state, f.status, (f.asked ?? []).map((q) => q.code)]) })
    await say('A rover\'s parts list, the supplier\'s spec pages, a steel EPD and the DOE\'s energy assessment workbook.', `Read in ${fmt(readSeconds, 0)} s as: parts list, spec sheet, EPD, DOE ITAC energy assessment. A layout new to the company is held until a person checks it.`, 7000, false, 'dropped')
  }

  let epdFile = null, figureKey = `gwp_a1a3_kg:${HAND.table}`
  if (runs('records')) {
    // Parts list: check the reading once, then packs or pieces.
    await go('/w/records')
    await openFile('parts_list.csv')
    await center(page.locator('[data-testid=reading-step]'))
    await say('It shows how it read each column, for the person to check once.', 'Each column beside its value on the first row: "# req in assy" is read as how many of the part go into one, "cost pp" as the price of one.', 6500, false, 'parts-reading')
    await page.getByRole('button', { name: 'Confirm the reading' }).click()
    await settle(1500)
    await center(panel().getByText(/sold in packs/))
    await say('Then it asks only what it cannot know: do these quantities count packs or pieces?', '31 lines name a pack size, so the price and the quantity are per pack. The answer is kept for this layout.', 6000, false, 'parts-packs')
    for (const b of await panel().getByRole('button', { name: 'Use the proposal' }).all()) await b.click()
    await panel().getByRole('button', { name: 'Save answers' }).click()
    await settle(2000)
    step('parts list answered')

    // Spec pages: the six moved pages.
    const list = (await api('/files')).files.find((f) => f.name === 'parts_list.csv')
    const listRead = (await api(`/files/${list.id}`)).result.read.lines
    const urlOf = new Map(listRead.map((l) => [String(l.fields.part_number), String(l.fields.url)]))
    const moved = Object.fromEntries(Object.entries(MOVED_03B).map(([sku, g]) => [urlOf.get(sku), { weight_g: g, material: 'Steel', source: 'read from the parent product page on 2026-11-11' }]))
    await go('/w/records')
    await openFile('gobilda-specs')
    await panel().locator('textarea').fill(JSON.stringify(moved, null, 1))
    await center(panel().locator('textarea'))
    await say('Six supplier pages had moved. Their weights come from the new pages, entered once, with where they came from.', 'Every number keeps its source: these six were read from the parent product pages on 2026-11-11.', 6500, false, 'specs-moved')
    await panel().getByRole('button', { name: 'Save answers' }).click()
    await settle(2000)
    step('specs answered')

    // ITAC: which plant.
    await go('/w/records')
    await openFile('ITAC_Database')
    const plantField = panel().locator('input').first()
    await center(plantField)
    await typeSlow(plantField, PLANT)
    await plantField.press('Enter')
    await say('Which plant is this? Pressing Enter does nothing; only the button saves.', `DOE ITAC database, 2026-08-30 release: one answer, and plant ${PLANT}'s whole record loads, each figure traced to its workbook cell.`, 5000, false, 'itac-plant')
    const { seconds: itacSeconds } = await rec.wait(async () => {
      await panel().getByRole('button', { name: 'Save answers' }).click()
      await page.waitForFunction(() => !document.querySelector('[data-testid=file-panel] input'), null, { timeout: 300000 }).catch(() => {})
      await settle(2000)
    })
    step('plant answered', { seconds: Number(itacSeconds.toFixed(1)) })

    // The EPD: read, then held for a person.
    epdFile = (await api('/files')).files.find((f) => /steel-dynamics/.test(f.name))
    await go('/w/records')
    await openFile('steel-dynamics')
    let epd = await api(`/files/${epdFile.id}`)
    const values = epd.result.read.values
    const gwp = Object.entries(values).filter(([k, v]) => k.startsWith('gwp_a1a3') && typeof v === 'number')
    log.epd.first = { status: epd.result.status, kind: epd.result.kind, asked: epd.result.asked.map((q) => ({ code: q.code, text: q.text })), values, flags: epd.result.read.flags }
    const hit = gwp.find(([k, v]) => k.endsWith(HAND.table) && Math.abs(v - HAND.figure) < 1) ?? gwp.find(([, v]) => Math.abs(v - HAND.figure) < 1)
    const diffs = []
    if (!String(values.declaration_number ?? '').includes('644')) diffs.push(`declaration number read as ${values.declaration_number ?? 'nothing'} (hand: ${HAND.declaration})`)
    if (values.declared_unit !== HAND.declared_unit) diffs.push(`declared unit read as ${values.declared_unit ?? 'nothing'} (hand: ${HAND.declared_unit})`)
    if (values.issue_date !== HAND.issue_date) diffs.push(`issue date read as ${values.issue_date ?? 'nothing'} (hand: ${HAND.issue_date})`)
    if (!hit) diffs.push(`no figure of ${HAND.figure} read in ${HAND.table}`)
    log.epd.diffs = diffs
    if (hit) figureKey = hit[0]
    step('epd first read', { figures: gwp.length, hit: hit ?? null, diffs })
    await say('The steel EPD is read, then held until a person checks it.', `${Object.keys(values).length} values, each beside where it was found: declaration ${values.declaration_number ?? 'not read'}, declared unit ${values.declared_unit ?? 'not read'}, A1 to A3 figures from ${gwp.length} tables.`, 8000, false, 'epd-read')
    const asksFormula = epd.result.asked.some((q) => q.code === 'which_formula')
    if (asksFormula) {
      const field = panel().locator('input').last()
      await center(field)
      await typeSlow(field, figureKey.slice(figureKey.indexOf(':') + 1))
      await say('The EPD covers eleven steel products. It asks which one the plant buys instead of picking one.', `One figure is never put on an item silently. The plant buys cold-rolled, fully processed sheet: ${HAND.table}.`, 6500, false, 'epd-which')
      await panel().getByRole('button', { name: 'Save answers' }).click()
      await settle(2500)
      step('epd formula answered', { table: HAND.table })
    }
    if (!diffs.length) {
      await center(panel().getByText(/Table 5-9/).first())
      await say(`The reading matches the page: ${HAND.table}, ${fmt(HAND.figure)} kg CO2e a tonne. The person confirms it as read.`, 'Hand reading, written before the 18 November run: Table 5-9, 1.40E+03 kg CO2e per tonne (A1 to A3). On 18 November that figure had to be typed in. The reader was fixed on this file since, and now it is read.', 9000, false, 'epd-confirm')
      await panel().getByRole('button', { name: 'Confirm as read' }).click()
    } else {
      const corrections = {}
      if (!hit) corrections[figureKey] = HAND.figure
      if (values.declared_unit !== HAND.declared_unit) corrections.declared_unit = HAND.declared_unit
      const fix = panel().getByLabel(/Or correct/)
      await center(fix)
      await typeSlow(fix, JSON.stringify(corrections))
      await say('A value is off, so the person corrects it before anything uses the file.', `Logged: ${diffs.join('; ')}.`, 8000, false, 'epd-correct')
      await panel().getByRole('button', { name: 'Save corrections' }).click()
    }
    await settle(2500)
    epd = await api(`/files/${epdFile.id}`)
    log.epd.after = { status: epd.result.status, answers: epd.answers }
    step('epd stated', { status: epd.result.status })
  } else {
    epdFile = (await api('/files')).files.find((f) => /steel-dynamics/.test(f.name))
  }

  // ── Products: the rover ──
  if (runs('rover')) {
    await go('/w/products')
    const had = (await api('/products/open-source-rover').catch(() => null))?.answer
    if (!had) {
    await page.getByRole('button', { name: 'From a parts list' }).click()
    const card = page.locator('.ds-card').filter({ has: page.getByRole('button', { name: 'Make the product' }) })
    await card.getByLabel('Name').fill('Open Source Rover')
    await card.getByLabel('Parts list (confirmed)').selectOption({ label: 'parts_list.csv' })
    await card.getByLabel('Spec records (optional)').selectOption({ label: 'gobilda-specs-2026-11-11.jsonl' })
    await say('One click turns the parts list and spec pages into a product.', 'The parts list gives the recipe; the spec pages give each part\'s weight and material; the Library gives the cited factors.', 5000, false, 'rover-make')
    await page.getByRole('button', { name: 'Make the product' }).click()
    await settle(2500)
    } else log.notes.push('the rover was already made (a --from re-run); not made again')
    await go('/w/products/open-source-rover')
    const rover = await api('/products/open-source-rover')
    const rs = rover.answer?.saved ?? {}
    const share = (rule) => rover.howSure?.shares?.find((s) => s.rule === rule)?.share
    step('rover', { cost: rs.cost, kg: rs.kg, mass: rs.massKg, shares: rover.howSure?.shares, improveFirst: rover.howSure?.improveFirst?.why })
    await say(`The rover: $${fmt(rs.cost, 2)} and ${fmt(rs.kg, 2)} kg CO2e each, cradle to gate.`, `${fmt(rs.massKg, 3)} kg of parts. Each line is its quantity times its dated price and factor, done by one engine.`, 8000, false, 'rover')
    const fixFirst = rover.howSure?.improveFirst
    const fixKg = fixFirst ? String(fixFirst.why).match(/([\d.]+) kg of it/)?.[1] : null
    if (rover.howSure?.shares) await say('It also says how sure it is, and what to fix first.', `${share('industry') ?? 0}% of the carbon rests on industry averages and ${share('proxy') ?? 0}% on a proxy.${fixFirst ? ` The ${fixFirst.input} has no factor: ${fixKg ?? '?'} kg of it in each rover, the largest unknown.` : ''}`, 8000)
    const results = page.getByRole('tab', { name: 'Results' })
    if (await results.count()) {
      if ((await results.getAttribute('aria-selected')) !== 'true') await results.click()
      await settle(1200)
      const hs = page.locator('[data-testid=hotspots]')
      if (await hs.count()) await hs.scrollIntoViewIfNeeded()
      const top = rover.hotspots?.byItems?.[0]
      if (top) await say('Where the carbon comes from, ranked, with the cost beside it.', `The ${top.name ?? 'top'} line leads at ${top.kgShare}% of the carbon. Every view adds back to the total.`, 6500, false, 'rover-hotspots')
    }
  }

  // ── Products: a bracket built in the editor ──
  let vs = []
  if (runs('bracket')) {
    await go('/w/products')
    const hadB = (await api('/products/painted-steel-bracket').catch(() => null))?.answer
    if (!hadB) {
      await page.getByRole('button', { name: 'New product' }).click()
      const card = page.locator('.ds-card').filter({ has: page.getByRole('button', { name: 'Make the product' }) })
      await card.getByLabel('Name').fill('Painted steel bracket')
      await page.getByRole('button', { name: 'Make the product' }).click()
      await settle(2000)
    }
    await go('/w/products/painted-steel-bracket')
    if (hadB) {
      // A --from re-run: the earlier run's open draft is thrown away, so the steps below start from the saved version.
      const discard = page.getByRole('button', { name: 'Discard', exact: true })
      if (await discard.count()) { await discard.click(); await settle(1500) }
      log.notes.push('the bracket was already made (a --from re-run); its open draft was discarded')
    }
    await say('Or build a product from scratch, step by step, from the Library.', 'Every edit goes into a draft shown before and after. Nothing saves until Save, and Enter never saves.', 5000)
    const addOp = async (seq, name, line) => {
      await page.getByLabel('Step', { exact: true }).fill(String(seq))
      await typeSlow(page.getByLabel('Name', { exact: true }), name)
      await page.getByLabel('Line (optional)', { exact: true }).fill(line)
      await page.getByRole('button', { name: 'Add', exact: true }).click()
      await settle(1200)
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
      await settle(1200)
    }
    await addItem('10 Cut and form', 'Steel sheet, 2 mm cold-rolled', '0.80', 'kg')
    await addItem('30 Powder coat', 'Polyester powder coating', '0.03', 'kg')
    await addItem('30 Powder coat', 'Electricity', '0.40', 'kWh')
    const draft = (await api('/products/painted-steel-bracket')).answer.draft
    step('bracket draft', { cost: draft.cost, kg: draft.kg })
    const bar = page.locator('[data-testid=draft-bar]')
    if (await bar.count()) await bar.scrollIntoViewIfNeeded()
    await say(`The draft: $${fmt(draft.cost, 4)} and ${fmt(draft.kg, 3)} kg CO2e a bracket, shown before anything is saved.`, 'Steel 0.80 kg, powder 0.03 kg and electricity 0.40 kWh, each times its cited factor from the Library.', 8000, false, 'bracket-draft')
    await page.getByRole('button', { name: /^Save (version \d+|\(replaces)/ }).click()
    await settle(2500)
    step('bracket saved')
  }

  // ── The EPD on the steel ──
  if (runs('factor')) {
    await go('/w/library')
    const lib = page.locator('.ds-card').filter({ has: page.getByRole('button', { name: 'Set the factor' }) }).first()
    await lib.locator('select').nth(0).selectOption({ label: epdFile.name })
    await settle(1500)
    const opt = await lib.locator('select').nth(1).locator('option').evaluateAll((os, key) => os.find((o) => o.value === key)?.value ?? null, figureKey)
    if (!opt) throw new Error(`the Library does not offer the figure ${figureKey}`)
    await lib.locator('select').nth(1).selectOption(figureKey)
    await lib.locator('select').nth(2).selectOption({ label: 'Steel sheet, 2 mm cold-rolled' })
    await say('Now the steel EPD goes on the steel, and every product that uses steel gets a new version.', `${fmt(HAND.figure)} kg CO2e a tonne becomes ${fmt(HAND.figure / 1000, 2)} kg per kg, a supplier figure in place of the Library's industry average.`, 6500, false, 'library-factor')
    await page.getByRole('button', { name: 'Set the factor' }).click()
    await settle(2500)
    const after = await api('/products/painted-steel-bracket')
    vs = after.versions
    // The saved version before the factor carries no kg in the versions list, so "before" is the draft's kg from this run.
    const beforeKg = vs[vs.length - 2]?.kg ?? log.steps.find((x) => x.name === 'bracket draft')?.kg ?? null
    const delta = beforeKg == null ? null : Number(vs[vs.length - 1].kg) - Number(beforeKg)
    step('factor set', { versions: vs.map((v) => [v.version, v.kg, v.cost, v.note]) })
    await go('/w/products/painted-steel-bracket')
    const hist = page.getByRole('tab', { name: /History/ })
    if (await hist.count()) { await hist.click(); await settle(1200) }
    await say(`Version ${vs.length}: ${fmt(vs[vs.length - 1].kg, 3)} kg CO2e. ${delta == null ? '' : `The steel EPD took ${fmt(Math.abs(delta), 3)} kg off each bracket.`}`, `By hand, before the 18 November run: 0.80 x (1.92 - 1.40) = 0.416 kg. The cost is unchanged at $${fmt(vs[vs.length - 1].cost, 4)}. History keeps every version and why it changed.`, 8500, false, 'bracket-history')
  } else {
    vs = (await api('/products/painted-steel-bracket')).versions ?? []
  }

  // ── The site's own product ──
  if (runs('siteproduct')) {
    await go('/w/products')
    const fromSite = page.getByRole('button', { name: /^From the site's production|^From the site record/ })
    await fromSite.waitFor({ timeout: 120000 })
    const label = await fromSite.innerText()
    await say('The plant\'s record also gives a product: what the site makes, carrying the year\'s energy.', 'ITAC does not say what a unit weighs, so the unit has no mass; the app says so wherever mass matters.', 6000)
    await fromSite.click()
    await settle(3000)
    step('site product', { button: label })
  }

  // ── Site ──
  let site = null, plan = null
  if (runs('site')) {
    await go('/w/site')
    site = await api('/site')
    const kind = (code) => site.cost?.byKind?.find((k) => k.code === code)
    const gas = kind('naturalGas:energy'), elec = kind('electricity:energy')
    step('site', { totalLocationT: site.emissions?.totalLocationT, scope1Kg: site.emissions?.scope1Kg, scope2LocationKg: site.emissions?.scope2LocationKg, scope2MarketKg: site.emissions?.scope2MarketKg, cost: site.cost?.energy, shareOfSales: site.cost?.shareOfSales, byKind: site.cost?.byKind, perUnit: site.perUnit, trace: site.emissions?.trace })
    await say(`The plant: ${fmt(site.emissions.totalLocationT, 1)} t CO2e from energy and $${fmt(site.cost.energy)} a year, ${site.cost.shareOfSales}% of its sales.`, `Scope 1 is ${fmt(gas?.usage ?? 0)} MMBtu of natural gas at EPA's factor; scope 2 is ${fmt(elec?.usage ?? 0)} kWh at eGRID RFC West, by location and by market, side by side.`, 8000, false, 'site')
    const three = page.getByText('Energy cost per unit: three answers, and why', { exact: false })
    if (await three.count() && site.perUnit) {
      await center(three)
      await say('Three answers to what energy costs per unit, and why they differ.', `Paid $${site.perUnit.paid.value}, should-cost $${site.perUnit.shouldCost.value} at EIA averages, charged to production $${site.perUnit.charged.value}.`, 8000, false, 'site-per-unit')
    }
    const wiBox = page.locator('#site-what-if, [data-testid=site-what-if]').first()
    if (await wiBox.count()) {
      await center(wiBox)
      await typeSlow(page.getByLabel('Electricity $/kWh'), '0.0862')
      await page.getByRole('button', { name: 'Show the change' }).click()
      await settle(1500)
      await center(wiBox.locator('table').first())
      const wi = await api('/site/what-if', { method: 'POST', body: JSON.stringify({ electricityPerKwh: '0.0862' }) })
      step('site what-if', { before: wi.before?.cost, after: wi.after?.cost })
      await say('What if the plant paid the average US industrial power price?', `At $0.0862 a kWh the year's energy is $${fmt(wi.after.cost)} instead of $${fmt(wi.before.cost)}. Nothing is saved; a change worth keeping goes on the Plan.`, 8000, false, 'site-what-if')
    }
  }

  // ── Plan ──
  if (runs('plan')) {
    await go('/w/plan')
    plan = await api('/plan?budget=20000')
    const nums = (ids) => ids.map((i) => `#${plan.options.find((o) => o.id === i).number}`).join(' and ')
    step('plan', { open: plan.open, done: plan.done, byMoney: plan.byMoney, byCarbon: plan.byCarbon, byNpv: plan.byNpv, npvAssumption: plan.npvAssumption, options: plan.options.map((o) => [o.number, o.status, o.cost, o.savesPerYear, o.avoidsTPerYear, o.npv]) })
    await say(`The DOE's ${plan.options.length} recommendations for this plant, ${plan.done.count} already done. With $20,000 to spend, what next?`, `By money: ${nums(plan.byMoney.best.ids)} save $${fmt(plan.byMoney.best.savesPerYear)} a year. By carbon: ${nums(plan.byCarbon.best.ids)} avoid ${fmt(Number(plan.byCarbon.best.avoidsKgPerYear) / 1000, 2)} t. Every set within the budget is checked.`, 8500, false, 'plan')
    const byCarbon = page.getByRole('radio', { name: /carbon/i }).or(page.getByRole('button', { name: /^Most carbon|^By carbon/i }))
    if (await byCarbon.count()) { await byCarbon.first().click().catch(() => {}); await settle(1500); await still('plan-carbon') }
  }

  // ── Forecast ──
  if (runs('forecast')) {
    await go('/w/forecast')
    const fc = await api('/forecast')
    const first = fc.rows[0], last = fc.rows[fc.rows.length - 1]
    step('forecast', { rule: fc.rule, rests: fc.rests, missing: fc.missing, outlook: fc.outlook, total: fc.total, rows: fc.rows })
    await say(`This year's energy: $${fmt(first.cost.reference)}. By ${last.year} it could be anywhere from $${fmt(Math.min(last.cost.low, last.cost.high))} to $${fmt(Math.max(last.cost.low, last.cost.high))}.`, 'The range is the EIA Annual Energy Outlook 2026: industrial power and gas in its high and low cases, in 2025 dollars.', 8000, false, 'forecast')
    const ids = plan?.byCarbon?.best?.ids ?? (await api('/plan?budget=20000')).byCarbon.best.ids
    const opts = plan?.options ?? (await api('/plan?budget=20000')).options
    const numbers = ids.map((i) => opts.find((o) => o.id === i).number)
    for (const n of numbers) { await page.getByRole('checkbox', { name: new RegExp(`#${n} `) }).first().click({ timeout: 5000 }).catch((e) => log.notes.push(`tick #${n} failed: ${e.message.slice(0, 120)}`)); await settle(800) }
    await settle(2000)
    const fc2 = await api(`/forecast?chosen=${ids.join(',')}`)
    const r1 = fc2.rows[1]
    step('forecast with cuts', { chosen: ids, row: r1 })
    if (r1?.withPlan) await say('Tick plan items and see them in the years ahead.', `With ${numbers.map((n) => `#${n}`).join(' and ')} in ${r1.year}: $${fmt(r1.withPlan.cost)} and ${fmt(r1.withPlan.carbonT, 1)} t instead of $${fmt(r1.cost.reference)} and ${fmt(r1.carbonT, 1)} t.`, 7500, false, 'forecast-cuts')
  }

  // ── Records > Checks and readiness: coverage and ties (they moved there with the V2 screen designs, 2026-12-04) ──
  if (runs('ties')) {
    await go('/w/records/readiness')
    const ties = await api('/ties')
    step('ties', { ties })
    const cov = page.locator('[data-testid=coverage]')
    if (await cov.count()) {
      await center(cov)
      // The caption is the section's own answer, read from the app on this run: the months it has and each gap.
      const covered = await api('/coverage')
      step('coverage', { coverage: covered })
      const g = covered?.gaps?.[0]
      const months = covered?.months ?? []
      const cell = months.length ? covered.rows?.find((r) => r.cells?.[months[0]]?.length)?.cells[months[0]][0] : null
      await say('It checks which records it has for each centre and month, and names what is missing.',
        `${cell ? `${months[0]} to ${months[months.length - 1]}, each month: "${cell}". ` : ''}${g ? `Missing: ${g.what}. It blocks ${g.blocks}; ${g.fix} would fill it.` : 'Nothing is missing for the records dropped.'}`,
        8500, false, 'coverage')
    }
    const tl = page.locator('[data-testid=ties]')
    if (await tl.count()) {
      await tl.scrollIntoViewIfNeeded()
      const energy = ties?.plant?.find((p) => p.what === 'Energy')
      if (energy) {
        const tied = Math.abs(Number(energy.notExplained)) < 0.005
        await say(tied ? `Energy ties to the dollar: $${fmt(energy.records, 2)} in the record, $${fmt(energy.model, 2)} carried by the products.` : `$${fmt(energy.notExplained, 2)} of the record's energy is not carried by any product, and it is named as such.`, 'A gap is never spread quietly across products: it ends in a named "not explained" line.', 7500, false, 'ties')
      }
    }
  }

  // ── Reports ──
  if (runs('reports')) {
    await go('/w/reports')
    await say('And it hands the answer on: a report in the ISO 14044 order, and a PACT footprint a customer\'s system can read.', 'The PACT file is checked against the published v3.0.3 schema before it is offered.', 7000, false, 'reports')
    const r = row('Painted steel bracket: PACT')
    if (await r.count()) {
      await r.getByRole('button', { name: 'Export' }).click()
      await page.waitForTimeout(1000)
      await page.getByRole('button', { name: 'Check and make it' }).click()
      await page.waitForTimeout(2000)
      await page.locator('[data-testid=pact-export]').scrollIntoViewIfNeeded()
      await say('First it asks what only the company can state.', 'Fossil carbon in the product, the IPCC report and the standards followed: the engine cannot know these, so it does not fill them in.', 7000, false, 'pact-asks')
      const pe = page.locator('[data-testid=pact-export]')
      const needs = await pe.innerText()
      log.notes.push('PACT still needed before the statements: ' + needs.replace(/\s+/g, ' ').slice(0, 600))
      await pe.getByLabel(/^Fossil carbon in one/).fill('0')
      await pe.getByLabel(/^IPCC report/).fill('AR6')
      await pe.getByLabel(/^Standards followed/).fill('ISO14067')
      if (/the records give no code|state the code/i.test(needs)) await pe.getByLabel(/^Product code/).fill('PSB-1')
      await page.getByRole('button', { name: 'Check and make it' }).click()
      await page.waitForTimeout(2500)
      const pact = await page.locator('[data-testid=pact-export]').innerText()
      step('pact', { valid: /Valid against/.test(pact), text: pact.slice(0, 400) })
      await say(/Valid against/.test(pact) ? `Valid. The bracket's footprint, ${fmt(vs[vs.length - 1]?.kg, 4)} kg CO2e, ready to send.` : 'The PACT check did not pass; the reason is on the screen.', 'The statements and the code typed here are placeholders for the demo; a real export carries the company\'s own.', 7500, false, 'pact')
    } else {
      step('pact', { valid: null, note: 'no PACT row for the bracket on Reports' })
    }
  }

  await say('From an empty company to a checked footprint, with every number traced to a file.', 'Recorded on the current build, 4 December 2026.', 6500, true, 'end')
  step('done')
} catch (e) {
  log.error = String(e?.stack ?? e)
  console.error(e)
  await still('stopped')
  await rec.say('The run stopped here.', String(e?.message ?? e).slice(0, 200), 3000).catch(() => {})
} finally {
  await rec.stop(log)
  await context.close()
  await browser.close()
  log.finished = new Date().toISOString()
  fs.writeFileSync(path.join(OUT, 'run-log.json'), JSON.stringify(log, null, 1))
  console.log('wrote', OUT, log.error ? 'WITH AN ERROR' : '')
}
