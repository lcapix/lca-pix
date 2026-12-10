#!/usr/bin/env node
/**
 * Stage 3 (the joins) on the real screens, from an empty company and real files. The first run signs up a new account
 * and keeps its generated sign-in in the gitignored env file (never printed); later runs sign in with it. Each --steps
 * part reads its screens and saves a screenshot and the text it checked into --out.
 *
 *   node scripts/demo/stage-3-screens-check.mjs --env .env.stage-3.local --base http://localhost:3281 --out DIR --steps site
 *   node scripts/demo/stage-3-screens-check.mjs --env .env.stage-3-site.local --out DIR --steps bills
 *   node scripts/demo/stage-3-screens-check.mjs --env .env.stage-3-intake.local --out DIR --steps site,intake
 *   node scripts/demo/stage-3-screens-check.mjs --env .env.stage-2-paints.local --prefix STAGE_2 --out DIR --steps paints
 *   node scripts/demo/stage-3-screens-check.mjs --env .env.stage-3-j2.local --company "Gate J2 company A" --out DIR \
 *     --steps site,intake,activity,formulas,grainger,verdicts --cited stage-2-cited.json
 *
 * --prefix names the sign-in keys in the env file (STAGE_3_EMAIL by default); an account made by another stage's check
 * is signed in with its own.
 */
import { chromium } from 'playwright'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { confirmIfAsked } from '../uat/confirm.mjs'
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d }
const BASE = arg('base', 'http://localhost:3281')
const OUT = path.resolve(arg('out', 'stage-3-screens-out'))
const ENV_FILE = path.resolve(arg('env', '.env.stage-3.local'))
const STEPS = new Set(arg('steps', 'site').split(','))
const COMPANY = arg('company', 'Stage 3 check company')
const PREFIX = arg('prefix', 'STAGE_3')
const CORPUS = path.resolve(process.cwd(), '..', 'corpus')
const BILLS = path.join(CORPUS, 'bills', 'nycha-electric-bills-holmes-towers-2024.csv')
const FORMULAS = path.resolve('tests', 'fixtures', 'paint-formulas', 'evonik-perfecoat-2024-guide-formulas.csv')
const GRAINGER = path.join(CORPUS, 'bills', 'hingham-grainger', '3H-Beals-Cove-Road---Grainger-Invoice.pdf')
const PAINTS = ['Interior matt wall paint', 'Semi-gloss trim paint']
if (!/\.env[^/]*\.local$/.test(path.basename(ENV_FILE))) throw new Error('--env must be a gitignored .env*.local file')
fs.mkdirSync(OUT, { recursive: true })
const log = { steps: [], error: null }
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
let n = 0
// A step's words with no page picture (the Grainger invoice names a person: only its vendor, number, dates, line and
// amount are kept, never its text, and its screens are pictured only where they show none of that).
const note = (name, data = {}) => { log.steps.push({ name, ...data }); console.log(name, JSON.stringify(data).slice(0, 800)) }
const shot = async (name, data = {}) => {
  const file = `${String(++n).padStart(2, '0')}-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`
  await page.screenshot({ path: path.join(OUT, file), fullPage: true })
  log.steps.push({ name, file, ...data })
  console.log(name, JSON.stringify(data).slice(0, 800))
}
const go = async (p) => { await page.goto(BASE + p); await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {}); await page.waitForTimeout(800) }
const text = async (sel) => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim()

async function signIn() {
  const env = fs.existsSync(ENV_FILE) ? Object.fromEntries(fs.readFileSync(ENV_FILE, 'utf8').split('\n').filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2))) : {}
  if (PREFIX !== 'STAGE_3') { env.STAGE_3_EMAIL = env[`${PREFIX}_EMAIL`]; env.STAGE_3_PASSWORD = env[`${PREFIX}_PASSWORD`] }
  if (!env.STAGE_3_EMAIL || !env.STAGE_3_PASSWORD) {
    if (PREFIX !== 'STAGE_3') throw new Error(`no ${PREFIX} sign-in in the env file`)
    // A new test account for this check: a generated address on the reserved example domain and a generated password,
    // written to the gitignored env file before use and never printed.
    env.STAGE_3_EMAIL = `stage3-${crypto.randomBytes(4).toString('hex')}@example.com`
    env.STAGE_3_PASSWORD = `${crypto.randomBytes(9).toString('base64url')}7a`
    fs.writeFileSync(ENV_FILE, `STAGE_3_EMAIL=${env.STAGE_3_EMAIL}\nSTAGE_3_PASSWORD=${env.STAGE_3_PASSWORD}\n`, { mode: 0o600 })
    await page.goto(BASE + '/auth/signup')
    await page.getByLabel('Your name').fill('Stage three check')
    await page.getByLabel('Email').fill(env.STAGE_3_EMAIL)
    await page.getByLabel('Password', { exact: true }).fill(env.STAGE_3_PASSWORD)
    const asked = Date.now() - 1000
    await page.getByRole('button', { name: 'Create account' }).click()
    // R6.5: the account opens from its emailed link (the local outbox), with its password.
    await confirmIfAsked(page, env.STAGE_3_EMAIL, env.STAGE_3_PASSWORD, { asked })
    const company = page.getByLabel(/company/i)
    if (await company.count()) await company.first().fill(COMPANY)
    await page.locator('button.edu-submit').click()
    await page.waitForURL(/\/(home|w\/|w$|books)/, { timeout: 60000 }).catch(() => {})
    log.steps.push({ name: 'signed up a new company', company: COMPANY })
    return
  }
  await page.goto(BASE + '/auth/login')
  await page.getByLabel('Email').fill(env.STAGE_3_EMAIL)
  await page.getByLabel('Password', { exact: true }).fill(env.STAGE_3_PASSWORD)
  await page.getByRole('button', { name: 'Log in' }).click()
  await page.waitForURL(/\/(home|w\/|w$|books)/, { timeout: 60000 })
}

/**
 * UI-8: a new company's first screen is the site step on every place (Records too: nothing asks for a bill first);
 * Connecticut preselects New England, New York preselects nothing and offers its four; the site saved, the screens open
 * and Site, Carbon says the region in words.
 */
async function site() {
  const step = page.getByRole('region', { name: 'Where is your site?' })
  for (const p of ['/w/site', '/w/records']) {
    await go(p)
    await step.waitFor({ timeout: 60000 })
    await shot(`site step on ${p}`, { shown: await step.isVisible(), dropZone: await page.locator('[data-testid=drop-input]').count() })
  }
  const state = step.getByLabel('State'), region = step.getByLabel('Grid region')
  await state.selectOption({ label: 'Connecticut' })
  await page.waitForTimeout(300)
  const ct = { region: await region.inputValue(), said: await step.getByRole('status').innerText() }
  await state.selectOption({ label: 'New York' })
  await page.waitForTimeout(300)
  const ny = { region: await region.inputValue(), said: await step.getByRole('status').innerText(), inState: await region.locator('optgroup').first().locator('option').allInnerTexts() }
  await region.selectOption('NYCW')
  await step.getByLabel('Site name').fill('Holmes Towers')
  await shot('site step filled', { ct, ny })
  await step.getByRole('button', { name: 'Save the site' }).click()
  await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {})
  await page.waitForTimeout(1500)
  const gone = !(await step.count())
  await go('/w/site/carbon')
  await page.waitForTimeout(1500)
  await shot('Site, Carbon after the site step', { stepGone: gone, header: await text('main') .then((t) => t.slice(0, 600)) })
}

const problem = async () => ((await page.locator('.ds-callout[role=alert]').count()) ? (await page.locator('.ds-callout[role=alert]').first().innerText()).trim() : null)
const cells = async (row) => (await row.locator('td').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim())

/**
 * CHK-1 on the site's bills: NYCHA's log posted (dropped, its reading confirmed, "Post N bills"), then the site's one verdict read where it shows: Site (the checks and the day-by-day row), Readiness
 * (the bills, day by day), Reports (the site report's warning) and the ledger Checks (no missing month between bills).
 */
async function bills() {
  await go('/w/records')
  const row = page.locator('tr', { hasText: path.basename(BILLS) }).first()
  if (!(await row.count())) await page.locator('[data-testid=drop-input]').setInputFiles([BILLS])
  await row.waitFor({ timeout: 120000 })
  if (!(await page.getByTestId('file-panel').count())) await row.getByRole('button', { name: /Answer|Open/ }).click()
  await page.getByTestId('file-panel').waitFor()
  if (await page.getByRole('button', { name: 'Confirm the reading' }).count()) await page.getByRole('button', { name: 'Confirm the reading' }).click()
  const postButton = page.getByRole('button', { name: /^Post \d+ bills$/ })
  const postedLine = page.getByTestId('effect')
  await postButton.or(postedLine).first().waitFor({ timeout: 120000 })
  if (await postButton.count()) { await postButton.click(); await postedLine.first().waitFor({ timeout: 120000 }) }
  await shot('bill log posted', { said: (await postedLine.first().innerText()).trim(), problem: await problem() })
  await go('/w/site')
  const checks = page.getByTestId('site-checks')
  await shot('Site: the site verdict', {
    checks: (await checks.count()) ? (await checks.innerText()).replace(/\s+/g, ' ').trim() : null,
    days: await cells(page.locator('tr', { hasText: 'bills, day by day' }).first()),
    header: (await text('main')).slice(0, 300),
  })
  await go('/w/records/readiness')
  await page.getByText('The bills, day by day').first().waitFor({ timeout: 60000 }).catch(() => {})
  const sec = page.locator('section', { hasText: 'The bills, day by day' }).first()
  await shot('Readiness: the bills, day by day', { rows: (await sec.count()) ? (await sec.innerText()).replace(/\s+/g, ' ').trim() : null })
  await go('/w/reports')
  await shot('Reports: the site report', { site: await cells(page.locator('tr', { hasText: 'Site: emissions, energy and cost' }).first()) })
  await go('/w/reports/checks')
  await page.getByText(/Ledger checks/).first().waitFor({ timeout: 60000 }).catch(() => {})
  const ledger = page.locator('section', { hasText: 'Ledger checks' }).first()
  await shot('ledger checks', { text: (await ledger.count()) ? (await ledger.innerText()).replace(/\s+/g, ' ').trim().slice(0, 600) : null })
}

/**
 * INT-1 on a new company (after the site step): NYCHA's log goes one guided path. Each step reads the file's one state
 * in words on Records, what Site says while the file waits, the reading in words (columns, row 2's values, the columns
 * not used, how sure), the columns' change form (opened and closed, nothing changed), step 2's meter in words (preselected
 * from the log's kWh), the post and its effect line; then the same file dropped again is refused, with why.
 */
async function intake() {
  const stateOf = async () => cells(page.locator('tr', { hasText: path.basename(BILLS) }).first()).then((c) => c[2])
  await go('/w/records')
  await page.locator('[data-testid=drop-input]').setInputFiles([BILLS])
  const row = page.locator('tr', { hasText: path.basename(BILLS) }).first()
  await row.waitFor({ timeout: 120000 })
  await page.getByTestId('file-panel').waitFor({ timeout: 120000 })
  await page.getByTestId('reading-step').waitFor({ timeout: 60000 })
  const step = page.getByTestId('reading-step')
  await shot('step 1: the reading in words', {
    state: await stateOf(), steps: (await page.getByRole('list', { name: 'Steps' }).innerText()).replace(/\s+/g, ' ').trim(),
    columns: (await step.locator('tbody tr').all()).length, first: await cells(step.locator('tbody tr').first()),
    kwh: await cells(step.locator('tr', { hasText: 'consumption_kwh' }).first()),
    unused: (await step.getByText(/^Not used:/).innerText()).trim(), sure: (await step.getByRole('note').innerText()).trim(),
    rawProposal: await page.getByText(/Proposed:/).count(),
  })
  await step.getByRole('button', { name: 'Change a column' }).click()
  await shot('step 1: change a column', { selects: await step.locator('select').count(), total: await step.getByLabel('What current_charges holds').locator('option:checked').innerText() })
  await step.getByRole('button', { name: 'Keep the reading as proposed' }).click()
  await go('/w/site')
  await shot('Site while the file waits', { said: (await text('main')).slice(0, 400) })
  await go('/w/records')
  if (!(await page.getByTestId('file-panel').count())) await row.getByRole('button', { name: /Answer|Go on|Open/ }).click()
  await page.getByRole('button', { name: 'Confirm the reading' }).click()
  const post = page.getByTestId('post-bills')
  await post.waitFor({ timeout: 120000 })
  await page.waitForTimeout(800)
  const selected = async (label) => post.getByLabel(label).locator('option:checked').innerText()
  await shot('step 2: say what the bills are for', {
    badge: (await page.locator('a.ds-nav-item', { hasText: 'Records' }).innerText()).replace(/\s+/g, ' ').trim(),
    state: await stateOf(), service: await selected('What the meter measures'), unit: await selected('The unit the bills read in'),
    words: (await post.innerText()).replace(/\s+/g, ' ').trim().slice(0, 500), problem: await problem(),
  })
  await post.getByRole('button', { name: /^Post \d+ bills$/ }).click()
  await page.getByTestId('effect').waitFor({ timeout: 120000 })
  await page.locator('tr', { hasText: path.basename(BILLS) }).filter({ hasText: 'in the numbers' }).first().waitFor({ timeout: 60000 }).catch(() => {})
  await page.getByText('Nothing missing for the records dropped.').waitFor({ state: 'detached', timeout: 30000 }).catch(() => {})
  await shot('step 3: posted, and what changed', {
    effect: (await page.getByTestId('effect').innerText()).trim(), state: await stateOf(), problem: await problem(),
    badge: (await page.locator('a.ds-nav-item', { hasText: 'Records' }).innerText()).replace(/\s+/g, ' ').trim(),
    missing: (await page.locator('table', { hasText: 'What fills it' }).count()) ? (await page.locator('table', { hasText: 'What fills it' }).first().innerText()).replace(/\s+/g, ' ').trim() : 'Nothing missing',
  })
  await go('/w/site')
  await shot('Site after the post', { header: (await text('main')).slice(0, 500) })
  await go('/w/records')
  const missing = page.locator('table', { hasText: 'What fills it' }).first()
  await missing.waitFor({ timeout: 60000 }).catch(() => {})
  await shot('Records: the month-by-month view after the post', { missing: (await missing.count()) ? (await missing.innerText()).replace(/\s+/g, ' ').trim() : null, totalOnly: await page.getByText(/total only/).count() })
  await again()
}

/** INT-1: the same file dropped again is refused, listed with why; the kept one stays as it was, and is counted once. */
async function again() {
  await go('/w/records')
  await page.locator('[data-testid=drop-input]').setInputFiles([BILLS])
  const refused = page.locator('tr', { hasText: 'refused' }).first()
  await refused.waitFor({ timeout: 60000 })
  await page.waitForTimeout(800)
  await shot('the same file again: refused', { row: await cells(refused), kept: await cells(page.locator('tr', { hasText: 'in the numbers' }).first()), header: (await text('main')).slice(0, 160) })
}

/**
 * CHK-1 on products: the Stage 2 check's two Evonik paints, priced at USGS unit values. Beside each cost on the list and
 * on the product page, the share of the paint's mass it covers (matt 18.5%, trim 25.0%, by hand). A company made before
 * UI-8 meets the site step first: it is named and set to the US average, marked as an estimate (its site is not this
 * check's subject).
 */
async function paints() {
  await go('/w/products')
  const step = page.getByRole('region', { name: 'Where is your site?' })
  if (await step.count()) {
    await step.getByLabel('Site name').fill(arg('site-name', 'Paint formulations check'))
    await step.getByLabel('State').selectOption({ index: 1 })
    await step.getByLabel('Grid region').selectOption('US')
    await step.getByRole('button', { name: 'Save the site' }).click()
    await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {})
    await go('/w/products')
    log.steps.push({ name: 'site step answered: US average' })
  }
  const rows = {}
  for (const name of ['Interior matt', 'Semi-gloss trim']) rows[name] = await cells(page.locator('tr', { hasText: name }).first())
  await shot('Products: the paints with their coverage', { rows })
  await page.locator('a', { hasText: 'Interior matt' }).first().click()
  await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {})
  await page.waitForTimeout(1200)
  await shot('the matt paint: cost and its coverage', { header: (await text('main')).slice(0, 900), gate: (await page.getByTestId('mass-check').innerText()).replace(/\s+/g, ' ').trim() })
}

/**
 * ACT-1 and PER-2 on a new company (after the site step and NYCHA's log posted): its books are kept elsewhere, the new
 * company's default. Settings has that choice checked; the ledger's places are gone from Records, Reports, Forecast and
 * Settings; Forecast says why it has nothing; Site counts the bills by their service period.
 */
async function activity() {
  const tabs = async (screen, label) => {
    await go(screen)
    const nav = page.getByRole('navigation', { name: `${label} places` })
    return (await nav.count()) ? (await nav.getByRole('link').allInnerTexts()).map((t) => t.trim()) : []
  }
  await go('/w/settings')
  const form = page.locator('form', { hasText: "Where are the company's books kept?" })
  await form.waitFor({ timeout: 60000 })
  await shot('Settings: where the books are kept', {
    checked: (await form.locator('label', { has: page.locator('input:checked') }).innerText()).replace(/\s+/g, ' ').trim(),
    settingsTabs: await tabs('/w/settings', 'Settings'),
  })
  const places = { Records: await tabs('/w/records', 'Records'), Reports: await tabs('/w/reports', 'Reports'), Forecast: await tabs('/w/forecast', 'Forecast') }
  await go('/w/forecast')
  await shot('Forecast with the books elsewhere', { places, said: (await text('main')).slice(0, 500) })
  await go('/w/site')
  await shot('Site: the year by service period', { header: (await text('main')).slice(0, 900) })
  await go('/w/site/carbon')
  await page.waitForTimeout(1500)
  await shot("Site, Carbon (not a ledger page)", { notice: await page.getByText('this ledger page is hidden').count(), header: (await text('main')).slice(0, 700) })
}

/** ACT-1: books turned on in Settings; the bills already confirmed are entered, and the ledger's places come back. */
async function bookson() {
  await go('/w/settings')
  const form = page.locator('form', { hasText: "Where are the company's books kept?" })
  await form.waitFor({ timeout: 60000 })
  await form.getByLabel('Here, in LCAPIX').check()
  const note = (await form.innerText()).replace(/\s+/g, ' ').trim()
  await form.getByRole('button', { name: 'Save' }).click()
  await form.getByRole('status').or(form.locator('[role=alert]')).first().waitFor({ timeout: 120000 })
  await page.waitForTimeout(1500)
  await shot('Settings: books turned on', { note, saved: (await form.innerText()).replace(/\s+/g, ' ').trim() })
  await go('/w/records')
  const nav = page.getByRole('navigation', { name: 'Records places' })
  await shot('Records after books on', { tabs: (await nav.getByRole('link').allInnerTexts()).map((t) => t.trim()) })
}

/**
 * Gate J2, item 2 on company A: Evonik's two guide formulations (one CSV) dropped on Records and built on Products, the
 * cited USGS prices typed on the Library; then KRONOS 2310 read where it shows: the Library (its rows, its price), Stock
 * (the items table and the receipt picker) and both paints' pages.
 */
const CITED = STEPS.has('formulas') ? JSON.parse(fs.readFileSync(path.resolve(arg('cited', 'stage-2-cited.json')), 'utf8')) : null
async function formulas() {
  await go('/w/records')
  const row = page.locator('tr', { hasText: path.basename(FORMULAS) }).first()
  if (!(await row.count())) await page.locator('[data-testid=drop-input]').setInputFiles([FORMULAS])
  await row.waitFor({ timeout: 120000 })
  await page.waitForTimeout(1000)
  await shot('Records: the formulations read', { row: await cells(row), problem: await problem() })
  await go('/w/products')
  if (!(await page.locator('tbody tr', { hasText: PAINTS[0] }).count())) {
    await page.getByRole('button', { name: 'From BOMs and routings' }).click()
    const sel = page.locator('label', { hasText: 'BOMs' }).locator('select')
    await sel.selectOption(await sel.locator('option', { hasText: path.basename(FORMULAS) }).first().getAttribute('value'))
    await page.getByRole('button', { name: 'Make the product' }).click()
    await page.locator('tbody tr', { hasText: PAINTS[0] }).first().waitFor({ timeout: 120000 })
  }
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
  await go('/w/library')
  const kronos = (await page.locator('tbody tr', { hasText: 'KRONOS 2310' }).allInnerTexts()).map((r) => r.replace(/\s+/g, ' ').trim())
  const pickers = await page.locator('select').evaluateAll((els) => els.map((e) => [...e.options].filter((o) => /KRONOS 2310/.test(o.text)).length))
  await shot('Library: KRONOS 2310', { rows: kronos, inPickers: pickers, problem: await problem() })
  await go('/w/site/stock')
  await page.waitForTimeout(1500)
  const tables = await page.locator('table').evaluateAll((els) => els.map((t) => t.innerText.replace(/\s+/g, ' ')).filter((t) => /KRONOS 2310/.test(t)).map((t) => t.slice(0, 300)))
  const picker = await page.locator('select').evaluateAll((els) => els.flatMap((e) => [...e.options].map((o) => o.text)).filter((t) => /KRONOS 2310/.test(t)))
  const headings = (await page.locator('h2, h3').allInnerTexts()).map((t) => t.trim())
  await shot('Stock: KRONOS 2310', { inTables: tables, inReceiptPicker: picker, headings })
  for (const name of PAINTS) {
    await go('/w/products')
    await page.getByLabel('Find a product by name or code').fill(name)
    await page.waitForTimeout(600)
    const listRow = await cells(page.locator('tbody tr', { hasText: name }).first())
    await page.locator('tbody tr', { hasText: name }).first().getByRole('link').first().click()
    await page.waitForURL(/\/w\/products\/[^/?#]+/, { timeout: 120000 })
    await page.locator('[data-testid=how-sure]').waitFor({ timeout: 120000 })
    await page.waitForTimeout(800)
    const kronosRow = (await page.locator('tr', { hasText: 'KRONOS 2310' }).allInnerTexts()).map((r) => r.replace(/\s+/g, ' ').trim())
    await shot(`${name}: its page`, { listRow, header: await text('header.ds-header'), gate: await text('[data-testid=mass-check]'), howSure: await text('[data-testid=how-sure]'), kronos: kronosRow })
  }
}

/**
 * Gate J2, item 3 on company A: Grainger invoice 9485733381 dropped on Records, its reading confirmed, then confirmed on
 * the Review queue (vendor Grainger, line 1 on account 5700), as a company that keeps its books elsewhere confirms a bill;
 * Records then asks which item its line is (one question, Grainger's code beside it, no candidates), a new item is made,
 * and the file is in the numbers.
 */
async function grainger() {
  const name = path.basename(GRAINGER)
  const stateOf = async () => cells(page.locator('tr', { hasText: name }).first()).then((c) => c.slice(1, 4))
  await go('/w/records')
  const row = page.locator('tr', { hasText: name }).first()
  if (!(await row.count())) await page.locator('[data-testid=drop-input]').setInputFiles([GRAINGER])
  await row.waitFor({ timeout: 300000 })
  if (!(await page.getByTestId('file-panel').count())) await row.getByRole('button', { name: /Answer|Open|Go on/ }).click().catch(() => {})
  await page.getByTestId('file-panel').waitFor({ timeout: 300000 })
  await page.waitForTimeout(1000)
  if (await page.getByRole('button', { name: 'Confirm as read' }).count()) {
    await page.getByRole('button', { name: 'Confirm as read' }).click()
    await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {})
    await page.waitForTimeout(1500)
  }
  await go('/w/records')
  note('Grainger: read and held', { state: await stateOf(), problem: await problem() })
  await go('/w/records/documents')
  await page.getByRole('button', { name: `Review ${name}` }).click()
  const review = page.getByRole('region', { name: `Review ${name}` })
  await review.waitFor({ timeout: 60000 })
  await page.waitForTimeout(1000)
  const offered = review.getByRole('button', { name: 'Add them as a vendor' })
  const vendorOffered = (await offered.count()) ? (await review.locator('p', { has: offered }).locator('strong').first().innerText()).trim() : null
  if (await offered.count()) { await offered.click(); await page.waitForTimeout(1500) }
  const vendor = review.getByLabel('Vendor', { exact: true })
  const known = (await vendor.locator('option').allInnerTexts()).find((t) => /Grainger/.test(t))
  // The scan's reading names no vendor: a books-elsewhere company types it on the review (no Bills and payments place).
  const typed = !vendorOffered && !known
  if (typed) {
    await review.getByLabel('Or a new vendor, named').fill('Grainger')
    await review.getByRole('button', { name: 'Add the vendor' }).click()
    await page.waitForTimeout(1500)
  } else if (known && !(await vendor.locator('option:checked').innerText()).match(/Grainger/)) await vendor.selectOption({ label: known })
  const account = review.getByLabel('Line 1, Account')
  await page.waitForTimeout(500)
  await account.selectOption({ label: (await account.locator('option').allInnerTexts()).find((t) => /^5700\b/.test(t.trim())) })
  const head = { vendor: await vendor.locator('option:checked').innerText(), number: await review.getByLabel('Number').inputValue(), date: await review.getByLabel('Date', { exact: true }).inputValue(), due: await review.getByLabel('Due').inputValue() }
  const line = { amount: await review.getByLabel('Line 1, Amount').inputValue(), quantity: await review.getByLabel('Line 1, Quantity').inputValue(), unit: await review.getByLabel('Line 1, Unit').inputValue(), account: await account.locator('option:checked').innerText() }
  if (await review.getByRole('button', { name: 'Save', exact: true }).isEnabled()) {
    await review.getByRole('button', { name: 'Save', exact: true }).click()
    await page.waitForTimeout(2000)
  }
  const why = (await review.locator('[id^=approve-why-]').innerText()).trim()
  await review.getByRole('button', { name: 'Approve and post' }).click()
  const done = page.getByText(/^(Confirmed|Approved): bill/).first()
  await done.waitFor({ timeout: 120000 })
  note('Grainger: confirmed on the Review queue', { vendorOffered, typed, head, line, why, after: (await done.innerText()).trim() })
  await go('/w/records')
  await row.waitFor({ timeout: 60000 })
  const before = await stateOf()
  if (!(await page.getByTestId('file-panel').count())) await row.getByRole('button', { name: /Answer|Open|Go on/ }).click().catch(() => {})
  const which = page.getByTestId('which-item')
  await which.waitFor({ timeout: 60000 })
  const waiting = (await which.getByTestId('waiting-name').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim())
  await which.screenshot({ path: path.join(OUT, `${String(++n).padStart(2, '0')}-grainger-which-item.png`) })
  note('Grainger: which item is this line?', { state: before, question: (await which.locator('p').first().innerText()).trim(), waiting, candidates: await which.getByRole('button', { name: /^It is / }).count() })
  await which.getByLabel('Or a new item, named').fill('Dehumidifier, 50 pint')
  await which.getByRole('button', { name: 'Make it a new item' }).click()
  await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {})
  await page.waitForTimeout(2000)
  await go('/w/records')
  note('Grainger: a new item, and the file', { state: await stateOf(), problem: await problem() })
  await go('/w/library')
  note('Library: the new item', { rows: (await page.locator('tbody tr', { hasText: 'Dehumidifier, 50 pint' }).allInnerTexts()).map((r) => r.replace(/\s+/g, ' ').trim()) })
}

/** Gate J2, item 5 on company A: one verdict per thing, read on every screen that shows it. */
async function verdicts() {
  await go('/w/site')
  const checks = page.getByTestId('site-checks')
  await shot('Site: the verdict and the year', {
    checks: (await checks.count()) ? (await checks.innerText()).replace(/\s+/g, ' ').trim() : null,
    days: await cells(page.locator('tr', { hasText: 'bills, day by day' }).first()),
    header: (await text('main')).slice(0, 900),
  })
  await go('/w/records')
  const files = {}
  for (const f of [BILLS, FORMULAS, GRAINGER]) files[path.basename(f)] = await cells(page.locator('tr', { hasText: path.basename(f) }).first()).then((c) => c.slice(1, 4))
  await shot('Records: each file in one state', { files })
  await go('/w/records/readiness')
  await page.getByText('The bills, day by day').first().waitFor({ timeout: 60000 }).catch(() => {})
  const sec = page.locator('section', { hasText: 'The bills, day by day' }).first()
  await shot('Readiness', { bills: (await sec.count()) ? (await sec.innerText()).replace(/\s+/g, ' ').trim().slice(0, 900) : null, main: (await text('main')).slice(0, 900) })
  await go('/w/reports')
  const reportRows = (await page.locator('tbody tr').allInnerTexts()).map((r) => r.replace(/\s+/g, ' ').trim()).filter((r) => /Site|paint|Evonik/i.test(r))
  await shot('Reports', { rows: reportRows })
  await go('/w/reports/checks')
  await page.waitForTimeout(1500)
  await shot('Checks', { main: (await text('main')).slice(0, 2500) })
  await go('/w/products')
  const head = (await page.locator('thead tr').first().innerText()).replace(/\s+/g, ' | ')
  const rows = {}
  for (const name of PAINTS) rows[name] = await cells(page.locator('tbody tr', { hasText: name }).first())
  await shot('Products: the two paints', { head, rows, badges: await page.locator('tbody tr').evaluateAll((trs, names) => trs.filter((tr) => names.some((n) => tr.innerText.includes(n))).map((tr) => [...tr.querySelectorAll('span[title]')].map((s) => ({ text: s.innerText, title: s.getAttribute('title') }))), PAINTS) })
  // G3-3, G3-4, G3-6 on each paint's own page: each figure's number or "No number" with its reason, the figure verdicts,
  // the warnings and what passed.
  for (const name of PAINTS) {
    await go('/w/products')
    await page.getByLabel('Find a product by name or code').fill(name)
    await page.waitForTimeout(600)
    await page.locator('tbody tr', { hasText: name }).first().getByRole('link').first().click()
    await page.waitForURL(/\/w\/products\/[^/?#]+/, { timeout: 120000 })
    await page.locator('[data-testid=how-sure]').waitFor({ timeout: 120000 })
    await page.waitForTimeout(800)
    await shot(`${name}: its verdict`, { header: await text('header.ds-header'), gate: await text('[data-testid=mass-check]') })
  }
  await go('/w/site/carbon')
  await page.waitForTimeout(1500)
  // G3-2: the spend section, with each account's industry (a default marked) and the Grainger purchase's scope 3.
  const spend = page.locator('section', { hasText: 'Purchases counted from spend' }).first()
  await shot('Site, Carbon', { main: (await text('main')).slice(0, 1500), spend: (await spend.count()) ? (await spend.innerText()).replace(/\s+/g, ' ').trim().slice(0, 1500) : null })
}

/**
 * S9 (every save its own version), on the screens: the trim paint saved twice on one day through the editor's own calls
 * (its Water line 1 g more, then back as it was, so the paint ends as it started), then its History tab read: each save
 * keeps its number and note, and a save followed by another the same day shows no figures, with the reason.
 */
async function history() {
  const name = PAINTS[1]
  await go('/w/products')
  await page.getByLabel('Find a product by name or code').fill(name)
  await page.waitForTimeout(600)
  await page.locator('tbody tr', { hasText: name }).first().getByRole('link').first().click()
  await page.waitForURL(/\/w\/products\/[^/?#]+/, { timeout: 120000 })
  const id = decodeURIComponent(new URL(page.url()).pathname.split('/').pop())
  const saved = await page.evaluate(async (pid) => {
    const call = async (method, p, body) => {
      const res = await fetch(`/api/w${p}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('auth_token')}` }, ...(body ? { body: JSON.stringify(body) } : {}) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || String(res.status))
      return json
    }
    const d = await call('GET', `/products/${pid}`)
    const water = Object.values(d.model.recipes).flatMap((r) => r.operations.flatMap((o) => o.inputs).concat(r.unallocated)).find((i) => i.label === 'Water')
    const q = water.quantity
    await call('POST', `/products/${pid}/edit`, { action: 'setQuantity', args: { inputId: water.id, quantity: String(Number(q) + (water.unit === 'g' ? 1 : 0.001)) } })
    await call('POST', `/products/${pid}/save`, { note: 'S9 check: Water 1 g more' })
    await call('POST', `/products/${pid}/edit`, { action: 'setQuantity', args: { inputId: water.id, quantity: q } })
    await call('POST', `/products/${pid}/save`, { note: 'S9 check: Water back as it was' })
    return (await call('GET', `/products/${pid}`)).versions.map((v) => [v.version, v.note, v.cost, v.said ?? null])
  }, id)
  await page.reload()
  await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {})
  await page.getByRole('tab', { name: /History/ }).first().click().catch(async () => { await page.getByText('History', { exact: false }).first().click() })
  await page.waitForTimeout(1000)
  const rows = await page.locator('table tbody tr').evaluateAll((trs) => trs.map((tr) => tr.innerText.replace(/\s+/g, ' ').trim()))
  await shot(`${name}: two saves on one day, its History`, { saved, rows })
}

try {
  await signIn()
  if (STEPS.has('site')) await site()
  if (STEPS.has('intake')) await intake()
  if (STEPS.has('activity')) await activity()
  if (STEPS.has('bookson')) await bookson()
  if (STEPS.has('again')) await again()
  if (STEPS.has('bills')) await bills()
  if (STEPS.has('paints')) await paints()
  if (STEPS.has('formulas')) await formulas()
  if (STEPS.has('grainger')) await grainger()
  if (STEPS.has('verdicts')) await verdicts()
  if (STEPS.has('history')) await history()
} catch (e) {
  log.error = String(e?.stack ?? e)
  await page.screenshot({ path: path.join(OUT, 'error.png'), fullPage: true }).catch(() => {})
  console.error(log.error)
} finally {
  fs.writeFileSync(path.join(OUT, 'log.json'), JSON.stringify(log, null, 2))
  await browser.close()
}
