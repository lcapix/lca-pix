#!/usr/bin/env node
/**
 * Stage 2 (units, mass check, cited factors, one period) on the real screens, from an empty company and real files. The
 * first run signs up a new account and keeps its generated sign-in in the gitignored env file (never printed); later
 * runs sign in with it. Each --steps part reads its screens and saves a screenshot and the text it checked into --out.
 *
 *   node scripts/demo/stage-2-screens-check.mjs --env .env.stage-2.local --base http://localhost:3281 --out DIR --steps units --files <sap pull>
 */
import { chromium } from 'playwright'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { confirmIfAsked } from '../uat/confirm.mjs'

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d }
const BASE = arg('base', 'http://localhost:3281')
const OUT = path.resolve(arg('out', 'stage-2-screens-out'))
const ENV_FILE = path.resolve(arg('env', '.env.stage-2.local'))
const STEPS = new Set(arg('steps', 'units').split(','))
const COMPANY = arg('company', 'SAP sandbox paint plant')
if (!/\.env[^/]*\.local$/.test(path.basename(ENV_FILE))) throw new Error('--env must be a gitignored .env*.local file')

fs.mkdirSync(OUT, { recursive: true })
const log = { steps: [], error: null }
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
let n = 0
const shot = async (name, data = {}) => {
  const file = `${String(++n).padStart(2, '0')}-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`
  await page.screenshot({ path: path.join(OUT, file), fullPage: true })
  log.steps.push({ name, file, ...data })
  console.log(name, JSON.stringify(data).slice(0, 800))
}
const go = async (p) => { await page.goto(BASE + p); await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {}); await page.waitForTimeout(800) }
const problem = async () => ((await page.locator('.ds-callout[role=alert]').count()) ? (await page.locator('.ds-callout[role=alert]').first().innerText()).trim() : null)
const text = async (sel) => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim()

async function signIn() {
  const env = fs.existsSync(ENV_FILE) ? Object.fromEntries(fs.readFileSync(ENV_FILE, 'utf8').split('\n').filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2))) : {}
  if (!env.STAGE_2_EMAIL || !env.STAGE_2_PASSWORD) {
    // A new test account for this check: a generated address on the reserved example domain and a generated password,
    // written to the gitignored env file before use and never printed.
    env.STAGE_2_EMAIL = `stage2-${crypto.randomBytes(4).toString('hex')}@example.com`
    env.STAGE_2_PASSWORD = `${crypto.randomBytes(9).toString('base64url')}7a`
    fs.writeFileSync(ENV_FILE, `STAGE_2_EMAIL=${env.STAGE_2_EMAIL}\nSTAGE_2_PASSWORD=${env.STAGE_2_PASSWORD}\n`, { mode: 0o600 })
    await page.goto(BASE + '/auth/signup')
    await page.getByLabel('Your name').fill('Stage two check')
    await page.getByLabel('Email').fill(env.STAGE_2_EMAIL)
    await page.getByLabel('Password', { exact: true }).fill(env.STAGE_2_PASSWORD)
    const asked = Date.now() - 1000
    await page.getByRole('button', { name: 'Create account' }).click()
    // R6.5: the account opens from its emailed link (the local outbox), with its password.
    await confirmIfAsked(page, env.STAGE_2_EMAIL, env.STAGE_2_PASSWORD, { asked })
    const company = page.getByLabel(/company/i)
    if (await company.count()) await company.first().fill(COMPANY)
    await page.locator('button.edu-submit').click()
    await page.waitForURL(/\/(home|w\/|w$|books)/, { timeout: 60000 }).catch(() => {})
    log.steps.push({ name: 'signed up a new company', company: COMPANY })
    return
  }
  await page.goto(BASE + '/auth/login')
  await page.getByLabel('Email').fill(env.STAGE_2_EMAIL)
  await page.getByLabel('Password', { exact: true }).fill(env.STAGE_2_PASSWORD)
  await page.getByRole('button', { name: 'Log in' }).click()
  await page.waitForURL(/\/(home|w\/|w$|books)/, { timeout: 60000 })
}

/** A product's page from the list, by its code; waits until the page is the product's, not the list's. */
async function openProduct(code) {
  await go('/w/products')
  await page.getByLabel('Find a product by name or code').fill(code)
  await page.locator('tbody tr', { hasText: code }).first().getByRole('link').first().click()
  await page.waitForURL(/\/w\/products\/[^/?#]+/, { timeout: 120000 })
  await page.locator('[data-testid=how-sure]').waitFor({ timeout: 120000 })
  await page.waitForTimeout(800)
}

/** MOD-7 on the screens: CE900 (parts 100 times the bike) shows no number in the list, its header and Reports; Paint Purple is not checked. */
async function gate() {
  await go('/w/products')
  await page.getByLabel('Find a product by name or code').fill('CE900')
  const row = (await page.locator('tbody tr', { hasText: 'CE900' }).first().innerText()).replace(/\s+/g, ' | ')
  await shot('products list: CE900', { row, checksTitle: await page.locator('tbody tr', { hasText: 'CE900' }).first().locator('span[title]').last().getAttribute('title') })
  await openProduct('CE900')
  await shot('CE900: header', { header: await text('header.ds-header'), gate: await text('[data-testid=mass-check]') })
  await openProduct('CH_C_001')
  await shot('Paint Purple: gate', { header: await text('header.ds-header'), gate: await text('[data-testid=mass-check]') })
  await go('/w/reports')
  const rep = page.locator('tr', { hasText: 'Cruise Bike CE900: carbon and cost' }).first()
  await rep.waitFor({ timeout: 120000 })
  await shot('Reports: CE900', { report: (await rep.innerText()).replace(/\s+/g, ' '), stateButton: await rep.getByRole('button', { name: 'State what is left out' }).count() })
}

/** The SAP pull dropped on Records, products built from it; Paint Purple and PRIMAR500 per L; a density on the Library. */
async function units(dir) {
  await go('/w/records')
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => path.join(dir, f))
  if (!(await page.locator('tr', { hasText: 'A_BillOfMaterialItem' }).count())) {
    for (const f of files) {
      await page.locator('[data-testid=drop-input]').setInputFiles([f])
      await page.locator('tr', { hasText: path.basename(f) }).first().waitFor({ timeout: 600000 })
    }
  }
  await go('/w/products')
  if (!(await page.locator('tbody tr').count()) || (await page.getByRole('button', { name: /^From SAP/ }).count() && !(await page.locator('tbody tr', { hasText: 'CH_C_001' }).count()))) {
    await page.getByRole('button', { name: /^From SAP/ }).click()
    await page.locator('tbody tr', { hasText: 'CH_C_001' }).first().waitFor({ timeout: 1500000 })
  }
  const head = (await page.locator('thead tr').first().innerText()).replace(/\s+/g, ' | ')
  const row = async (code) => (await page.locator('tbody tr', { hasText: code }).first().innerText()).replace(/\s+/g, ' | ')
  await page.getByLabel('Find a product by name or code').fill('CH_C_001')
  await shot('products list: Paint Purple', { head, paint: await row('CH_C_001'), problem: await problem() })
  await page.getByLabel('Find a product by name or code').fill('PRIMAR500')
  await shot('products list: PRIMAR500', { primer: await row('PRIMAR500') })
  await page.getByLabel('Find a product by name or code').fill('CH_C_001')
  await openProduct('CH_C_001')
  await shot('Paint Purple: header', { header: await text('header.ds-header'), problem: await problem() })
  if (await page.getByRole('tab', { name: 'Recipe' }).count()) {
    await page.getByRole('tab', { name: 'Recipe' }).click()
    await page.waitForTimeout(800)
    await shot('Paint Purple: recipe', { recipe: (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 1200) })
  }
  // The Library: NMP's density as SAP's material master states it (3.000 KG per 1 L), restated by a person.
  await go('/w/library')
  const nmp = async () => (await page.locator('tr', { hasText: 'NMP' }).count()) ? (await page.locator('tr', { hasText: 'NMP' }).first().innerText()).replace(/\s+/g, ' | ') : null
  const before = await nmp()
  await page.getByLabel('Item for the density').selectOption('NMP')
  await page.getByLabel('Density', { exact: true }).fill('3.000')
  await page.getByLabel('Where the density comes from').fill('SAP material master NMP')
  await page.getByRole('button', { name: 'Save the density' }).click()
  await page.getByRole('status').first().waitFor({ timeout: 120000 })
  await page.waitForTimeout(1000)
  await shot('Library: NMP density stated', { before, status: await text('[role=status]'), after: await nmp(), problem: await problem() })
}

/**
 * The Library's weight form (MOD-7's fix path): the products and their made parts are offered, the made-parts table shows
 * what one of each weighs by its record (CE900: SAP's 15.348 kg), and a range is refused with nothing saved. No weight is
 * saved here: the sandbox gives no corrected weight to state.
 */
async function weight() {
  await go('/w/library')
  const form = page.locator('form', { hasText: 'State what one piece weighs' })
  await form.waitFor({ timeout: 120000 })
  const groups = await page.getByLabel('Item for the weight').locator('optgroup').evaluateAll((gs) => gs.map((g) => `${g.label} (${g.children.length})`))
  const ce = page.locator('tr', { hasText: 'FG-MZ-FG-CE900' }).first()
  const ceRow = (await ce.count()) ? (await ce.innerText()).replace(/\s+/g, ' | ') : null
  await page.getByLabel('Item for the weight').selectOption({ label: 'Cruise Bike CE900' })
  await page.getByLabel('Weight', { exact: true }).fill('15 to 16')
  await page.getByLabel('Where the weight comes from').fill('screen check: a range is refused')
  await page.getByRole('button', { name: 'Save the weight' }).click()
  await page.waitForTimeout(1500)
  await shot('Library: the weight form', { groups, ceRow, refused: await problem(), ceAfter: (await ce.count()) ? (await ce.innerText()).replace(/\s+/g, ' | ') : null })
  // FB-3 on Reports: the PACT footprint asks only why inputs are left out, never the share.
  await go('/w/reports')
  const pact = page.locator('tr', { hasText: /^Paint Purple: PACT/ }).first()
  await pact.waitFor({ timeout: 120000 })
  await shot('Reports: Paint Purple PACT', { pact: (await pact.innerText()).replace(/\s+/g, ' ') })
}

/**
 * EXP-4 on the Library: a cited factor typed for the steel (worldsteel's 2025 indicators, global average, 2024 data), a
 * range refused first with nothing saved; the steel's row then says secondary (global average), 2024, global.
 */
async function cited() {
  await go('/w/library')
  const steelRow = async () => (await page.locator('tbody tr', { hasText: 'Steel sheet, 2 mm cold-rolled' }).first().innerText()).replace(/\s+/g, ' | ')
  const before = await steelRow()
  const fill = async (value) => {
    await page.getByLabel('Item for the factor').selectOption({ label: 'Steel sheet, 2 mm cold-rolled' })
    await page.getByLabel('Factor (kg CO2e)').fill(value)
    await page.getByLabel('Factor per unit').fill('kg')
    await page.getByLabel('Primary or secondary').selectOption('secondary')
    await page.getByLabel('Where the factor holds').fill('global')
    await page.getByLabel("Year of the factor's source").fill('2024')
    await page.getByLabel('Where the factor comes from').fill('worldsteel Sustainability Indicators 2025')
    await page.getByRole('button', { name: 'Save the factor' }).click()
    await page.waitForTimeout(1500)
  }
  await fill('1.8 to 2.0')
  const refused = await problem()
  if (refused) await page.locator('.ds-callout[role=alert]').getByRole('button').first().click().catch(() => {})
  await fill('1.92')
  await shot('Library: a cited factor typed for the steel', { before, refused, status: (await page.locator('[role=status]').count()) ? await text('[role=status]') : null, after: await steelRow(), problem: await problem() })
}

/**
 * FB-1 and PER-1 on the real screens, from an empty company and NYCHA's real 2024 bill log: posted on Records; the region
 * set to the US average, then NYCW, on Carbon (inside the shell); Site and Carbon on the same year each time, the second
 * region re-posting the lines and History saying so; then 2025 picked on the bar and both screens move to it.
 */
async function period() {
  const BILLS = path.resolve(process.cwd(), '..', 'corpus', 'bills', 'nycha-electric-bills-holmes-towers-2024.csv')
  await go('/w/records')
  const row = page.locator('tr', { hasText: path.basename(BILLS) }).first()
  if (!(await row.count())) await page.locator('[data-testid=drop-input]').setInputFiles([BILLS])
  await row.waitFor({ timeout: 120000 })
  if (!(await page.getByTestId('file-panel').count())) await row.getByRole('button', { name: /Answer|Open/ }).click()
  await page.getByTestId('file-panel').waitFor()
  if (await page.getByRole('button', { name: 'Use the proposal' }).count()) {
    await page.getByRole('button', { name: 'Use the proposal' }).first().click()
    await page.getByRole('button', { name: 'Save answers' }).click()
  }
  const postButton = page.getByRole('button', { name: /^Post \d+ bills$/ })
  const postedLine = page.getByRole('status').filter({ hasText: /^Posted/ })
  await postButton.or(postedLine).first().waitFor({ timeout: 120000 })
  if (await postButton.count()) { await postButton.click(); await postedLine.first().waitFor({ timeout: 120000 }) }
  await shot('Records: the NYCHA log posted', { said: (await postedLine.first().innerText()).trim(), problem: await problem() })
  const bar = async () => (await page.getByRole('region', { name: 'Reporting period' }).count()) ? (await page.getByRole('region', { name: 'Reporting period' }).innerText()).replace(/\s+/g, ' ').trim() : null
  const barYear = async () => (await page.getByRole('region', { name: 'Reporting period' }).count()) ? await page.getByLabel('Reporting year').inputValue() : null
  const site = async (label) => {
    await go('/w/site')
    await page.locator('h2', { hasText: 'Emissions' }).waitFor({ timeout: 120000 })
    // The Emissions heading's table: what follows the heading up to the next one.
    const emissions = (await page.locator('h2', { hasText: 'Emissions' }).first().evaluate((el) => { let t = ''; let x = el.nextElementSibling; while (x && x.tagName !== 'H2') { t += ' ' + x.innerText; x = x.nextElementSibling } return t })).replace(/\s+/g, ' ').trim().slice(0, 700)
    await shot(`Site: ${label}`, { bar: await bar(), header: await text('header.ds-header'), emissions })
  }
  const carbon = async (label, region) => {
    await go('/w/site/carbon')
    const sel = page.locator('label', { hasText: 'eGRID subregion' }).locator('xpath=..').locator('select').first()
    await sel.waitFor({ timeout: 120000 })
    let saved = null
    if (region && (await sel.inputValue()) !== region) {
      await sel.selectOption(region)
      await page.getByRole('button', { name: 'Save', exact: true }).first().click()
      await page.getByText(/ saved\./).first().waitFor({ timeout: 120000 })
      saved = (await page.getByText(/ saved\./).first().innerText()).trim()
      await page.waitForTimeout(1500)
    }
    const ownYearPicker = await page.locator('header.ds-header select').count()
    await shot(`Carbon: ${label}`, { bar: await bar(), barYear: await barYear(), ownYearPicker, saved, main: (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 900), problem: await problem() })
  }
  await carbon('region set to the US average', 'US')
  await site('at the US average')
  await carbon('region changed to NYCW', 'NYCW')
  await site('at NYCW')
  await go('/w/records/history')
  await page.waitForTimeout(1500)
  const rows = (await page.locator('tbody tr').allInnerTexts()).map((r) => r.replace(/\s+/g, ' ').trim()).filter((r) => /settings|Emissions/i.test(r)).slice(0, 8)
  await shot('History: the region change and the re-post', { rows })
  // PER-1: 2025 picked on the bar; Site and Carbon both move to it.
  await go('/w/site')
  await page.getByLabel('Reporting year').selectOption('2025')
  await page.getByRole('button', { name: 'Use 2025' }).click()
  await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {})
  await page.waitForTimeout(2000)
  await site('2025 picked on the bar')
  await carbon('2025 picked on the bar', null)
  await go('/w/records/history')
  await page.waitForTimeout(1500)
  await shot('History: the reporting year picked', { rows: (await page.locator('tbody tr').allInnerTexts()).map((r) => r.replace(/\s+/g, ' ').trim()).filter((r) => /reporting year/i.test(r)).slice(0, 3) })
  // Back to the year the bills cover.
  await go('/w/site')
  await page.getByRole('button', { name: 'Go back to the year the bills cover' }).click()
  await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {})
  await page.waitForTimeout(2000)
  await site('back to the year the bills cover')
}

/**
 * The Stage 2 check (option 2): Evonik's two PERFECOAT guide formulations, transcribed into an Odoo-layout BOM
 * (tests/fixtures/paint-formulas), dropped on Records and built on Products; the cited public prices and footprints
 * typed on the Library, each with its source, year and geography; then each paint's list row and page read back.
 */
const CITED = STEPS.has('paints') ? JSON.parse(fs.readFileSync(path.resolve(arg('cited', 'stage-2-cited.json')), 'utf8')) : null
async function paints() {
  const FILE = path.resolve('tests', 'fixtures', 'paint-formulas', 'evonik-perfecoat-2024-guide-formulas.csv')
  await go('/w/records')
  const row = page.locator('tr', { hasText: path.basename(FILE) }).first()
  if (!(await row.count())) await page.locator('[data-testid=drop-input]').setInputFiles([FILE])
  await row.waitFor({ timeout: 120000 })
  if (!(await page.getByTestId('file-panel').count())) await row.getByRole('button', { name: /Answer|Open/ }).click().catch(() => {})
  await page.waitForTimeout(1000)
  await shot('Records: the formulations read', { row: (await row.innerText()).replace(/\s+/g, ' '), panel: (await page.getByTestId('file-panel').count()) ? (await page.getByTestId('file-panel').innerText()).replace(/\s+/g, ' ').slice(0, 900) : null })
  await go('/w/products')
  if (!(await page.locator('tbody tr', { hasText: 'Evonik guide formulation' }).count())) {
    await page.getByRole('button', { name: 'From BOMs and routings' }).click()
    const sel = page.locator('label', { hasText: 'BOMs' }).locator('select')
    await sel.selectOption(await sel.locator('option', { hasText: path.basename(FILE) }).first().getAttribute('value'))
    await page.getByRole('button', { name: 'Make the product' }).click()
    await page.locator('tbody tr', { hasText: 'Evonik guide formulation' }).first().waitFor({ timeout: 120000 })
  }
  // The cited figures, typed on the Library (prices on the price form, footprints on the cited-factor form).
  await go('/w/library')
  for (const c of CITED.prices) {
    await page.getByLabel('Item for the price').selectOption({ label: c.item })
    await page.getByLabel('Price ($)').fill(c.value)
    await page.getByLabel('Price per unit').fill(c.perUnit)
    await page.getByLabel('Where the price comes from').fill(c.source)
    await page.getByRole('button', { name: 'Save the rate' }).click()
    await page.waitForTimeout(1500)
    log.steps.push({ name: `price typed: ${c.item}`, problem: await problem() })
  }
  for (const c of CITED.factors) {
    await page.getByLabel('Item for the factor').selectOption({ label: c.item })
    await page.getByLabel('Factor (kg CO2e)').fill(c.value)
    await page.getByLabel('Factor per unit').fill(c.perUnit)
    await page.getByLabel('Primary or secondary').selectOption('secondary')
    await page.getByLabel('Where the factor holds').fill(c.geography)
    await page.getByLabel("Year of the factor's source").fill(c.year)
    await page.getByLabel('Where the factor comes from').fill(c.source)
    await page.getByLabel('Link to the source (if any)').fill(c.url)
    await page.getByRole('button', { name: 'Save the factor' }).click()
    await page.waitForTimeout(1500)
    log.steps.push({ name: `factor typed: ${c.item}`, problem: await problem() })
  }
  const bought = (await page.locator('tbody tr').allInnerTexts()).map((r) => r.replace(/\s+/g, ' ')).filter((r) => /KRONOS 2310|Talc|Kaolin|OMYACARB/.test(r))
  await shot('Library: the cited prices and footprints', { bought, problem: await problem() })
  await go('/w/products')
  await page.getByLabel('Find a product by name or code').fill('Evonik guide formulation')
  await page.waitForTimeout(800)
  const head = (await page.locator('thead tr').first().innerText()).replace(/\s+/g, ' | ')
  const rows = (await page.locator('tbody tr', { hasText: 'Evonik guide formulation' }).allInnerTexts()).map((r) => r.replace(/\s+/g, ' | '))
  await shot('Products: the two paints', { head, rows })
  for (const name of ['Interior matt wall paint', 'Semi-gloss trim paint']) {
    await go('/w/products')
    await page.getByLabel('Find a product by name or code').fill(name)
    await page.locator('tbody tr', { hasText: name }).first().getByRole('link').first().click()
    await page.waitForURL(/\/w\/products\/[^/?#]+/, { timeout: 120000 })
    await page.locator('[data-testid=how-sure]').waitFor({ timeout: 120000 })
    await page.waitForTimeout(800)
    await shot(`${name}: its page`, { header: await text('header.ds-header'), gate: await text('[data-testid=mass-check]'), howSure: await text('[data-testid=how-sure]'), main: (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 2500) })
  }
}

try {
  await signIn()
  if (STEPS.has('units')) await units(arg('files'))
  if (STEPS.has('gate')) await gate()
  if (STEPS.has('weight')) await weight()
  if (STEPS.has('cited')) await cited()
  if (STEPS.has('period')) await period()
  if (STEPS.has('paints')) await paints()
} catch (e) {
  log.error = String(e?.stack ?? e)
  await page.screenshot({ path: path.join(OUT, 'error.png'), fullPage: true }).catch(() => {})
  console.error(log.error)
} finally {
  fs.writeFileSync(path.join(OUT, 'log.json'), JSON.stringify(log, null, 2))
  await browser.close()
}
