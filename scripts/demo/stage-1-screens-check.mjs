#!/usr/bin/env node
/**
 * Stage 1 (trust and plain words) on the real screens, from an empty company and real files. The first run signs up a
 * new account and keeps its generated sign-in in the gitignored env file (never printed); later runs sign in with it.
 * Each --steps part reads its screens and saves a screenshot and the text it checked into --out.
 *
 *   node scripts/demo/stage-1-screens-check.mjs --env .env.stage-1.local --base http://localhost:3281 --out DIR --steps site
 */
import { chromium } from 'playwright'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { confirmIfAsked } from '../uat/confirm.mjs'

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d }
const BASE = arg('base', 'http://localhost:3281')
const OUT = path.resolve(arg('out', 'stage-1-screens-out'))
const ENV_FILE = path.resolve(arg('env', '.env.stage-1.local'))
const STEPS = new Set(arg('steps', 'site').split(','))
const COMPANY = arg('company', 'Holmes Towers plant')
if (!/\.env[^/]*\.local$/.test(path.basename(ENV_FILE))) throw new Error('--env must be a gitignored .env*.local file')
const CORPUS = path.resolve(process.cwd(), '..', 'corpus')
const BILLS = path.join(CORPUS, 'bills', 'nycha-electric-bills-holmes-towers-2024.csv')
const BOOK = path.join(CORPUS, 'erp-odoo', 'odoo-demo-exports-as-tabs.xlsx')

fs.mkdirSync(OUT, { recursive: true })
const log = { steps: [], error: null }
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
let n = 0
const shot = async (name, data = {}) => {
  const file = `${String(++n).padStart(2, '0')}-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`
  await page.screenshot({ path: path.join(OUT, file), fullPage: true })
  log.steps.push({ name, file, ...data })
  console.log(name, JSON.stringify(data).slice(0, 600))
}
const go = async (p) => { await page.goto(BASE + p); await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {}); await page.waitForTimeout(800) }
const problem = async () => ((await page.locator('.ds-callout[role=alert]').count()) ? (await page.locator('.ds-callout[role=alert]').first().innerText()).trim() : null)
const text = async (sel) => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim()
const section = async (heading) => {
  const h = page.locator('h2', { hasText: heading }).first()
  if (!(await h.count())) return null
  return (await h.evaluate((el) => { let s = ''; let x = el.nextElementSibling; while (x && x.tagName !== 'H2') { s += ' ' + x.innerText; x = x.nextElementSibling } return s })).replace(/\s+/g, ' ').trim()
}

async function signIn() {
  const env = fs.existsSync(ENV_FILE) ? Object.fromEntries(fs.readFileSync(ENV_FILE, 'utf8').split('\n').filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2))) : {}
  if (!env.STAGE_1_EMAIL) {
    // A new test account for this check: a generated address on the reserved example domain and a generated password,
    // written to the gitignored env file before use and never printed.
    env.STAGE_1_EMAIL = `stage1-${crypto.randomBytes(4).toString('hex')}@example.com`
    env.STAGE_1_PASSWORD = `${crypto.randomBytes(9).toString('base64url')}7a`
    fs.writeFileSync(ENV_FILE, `STAGE_1_EMAIL=${env.STAGE_1_EMAIL}\nSTAGE_1_PASSWORD=${env.STAGE_1_PASSWORD}\n`, { mode: 0o600 })
    await page.goto(BASE + '/auth/signup')
    await page.getByLabel('Your name').fill('Stage one check')
    await page.getByLabel('Email').fill(env.STAGE_1_EMAIL)
    await page.getByLabel('Password', { exact: true }).fill(env.STAGE_1_PASSWORD)
    const asked = Date.now() - 1000
    await page.getByRole('button', { name: 'Create account' }).click()
    // R6.5: the account opens from its emailed link (the local outbox), with its password.
    await confirmIfAsked(page, env.STAGE_1_EMAIL, env.STAGE_1_PASSWORD, { asked })
    const company = page.getByLabel(/company/i)
    if (await company.count()) await company.first().fill(COMPANY)
    await page.locator('button.edu-submit').click()
    await page.waitForURL(/\/(home|w\/|w$|books)/, { timeout: 60000 }).catch(() => {})
    log.steps.push({ name: 'signed up a new company', company: COMPANY })
    return
  }
  await page.goto(BASE + '/auth/login')
  await page.getByLabel('Email').fill(env.STAGE_1_EMAIL)
  await page.getByLabel('Password', { exact: true }).fill(env.STAGE_1_PASSWORD)
  await page.getByRole('button', { name: 'Log in' }).click()
  await page.waitForURL(/\/(home|w\/|w$|books)/, { timeout: 60000 })
}

async function billLog() {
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
  if (await postButton.count()) {
    await postButton.click()
    await postedLine.first().waitFor({ timeout: 120000 })
  }
  await shot('bill log posted', { said: (await postedLine.first().innerText()).trim(), problem: await problem() })
}

async function site() {
  await billLog()
  await go('/w/site')
  await page.locator('h2', { hasText: 'Emissions' }).waitFor({ timeout: 120000 })
  await shot('site from the bill log', {
    header: await text('header.ds-header').catch(() => null),
    warning: (await page.locator('.ds-callout[role=status]').count()) ? await text('.ds-callout[role=status]') : null,
    emissions: await section('Emissions'),
    energy: await section('Energy and cost'),
    demand: await section('Electricity demand'),
    coverage: await section('What we have, and what is missing'),
    peers: await section('Beside plants'),
    problem: await problem(),
  })
}

/** SAP's sandbox pulled twice (ID-6: the second says what was unchanged), then the products built from it (MOD-1). */
async function sap() {
  await go('/w/records')
  const said = page.getByRole('status').filter({ hasText: /SAP entit/ })
  const pull = async (name) => {
    await page.getByRole('button', { name: 'Pull from SAP' }).click()
    await said.or(page.locator('.ds-callout[role=alert]')).first().waitFor({ timeout: 1500000 })
    await shot(name, { said: (await said.count()) ? (await said.first().innerText()).trim() : null, problem: await problem() })
  }
  await pull('first pull from SAP')
  await pull('second pull from SAP')
  await go('/w/products')
  const build = page.getByRole('button', { name: /^From SAP/ })
  await build.waitFor({ timeout: 120000 })
  await build.click()
  await page.locator('tr', { hasText: 'FIN228' }).or(page.locator('.ds-callout[role=alert]')).first().waitFor({ timeout: 1500000 })
  const fin = page.locator('tr', { hasText: 'FIN228' }).first()
  await shot('products from SAP', { fin228: (await fin.count()) ? (await fin.innerText()).replace(/\s+/g, ' ') : null, problem: await problem() })
}

/** Products from the Odoo workbook's tabs, then the list (code, search, sort, CSV) and the Table's page. */
async function products() {
  await go('/w/records')
  if (!(await page.locator('tr', { hasText: 'odoo-demo-exports-as-tabs.xlsx' }).count())) await page.locator('[data-testid=drop-input]').setInputFiles([BOOK])
  await page.locator('tr', { hasText: 'odoo-demo-exports-as-tabs.xlsx › work_center_time_logs.csv' }).first().waitFor({ timeout: 120000 })
  await go('/w/products')
  if (!(await page.getByRole('link', { name: 'Table', exact: true }).count())) {
    await page.getByRole('button', { name: 'From BOMs and routings' }).click()
    const pick = async (label, tab) => {
      const sel = page.locator('label', { hasText: label }).locator('select')
      await sel.selectOption(await sel.locator('option', { hasText: `› ${tab}.csv` }).getAttribute('value'))
    }
    await pick('BOMs', 'bills_of_materials'); await pick('Operations', 'operations'); await pick('Work centre rates', 'work_centers'); await pick('Item prices', 'products')
    await page.getByRole('button', { name: 'Make the product' }).click()
    await page.getByRole('link', { name: 'Table', exact: true }).waitFor({ timeout: 120000 })
  }
  await shot('product list with codes', { rows: (await page.locator('tbody tr').allInnerTexts()).map((r) => r.replace(/\s+/g, ' ')) })
  await page.getByLabel('Find a product by name or code').fill('FURN_96')
  await shot('product list searched by code', { rows: (await page.locator('tbody tr').allInnerTexts()).map((r) => r.replace(/\s+/g, ' ')) })
  await page.getByLabel('Find a product by name or code').fill('')
  await page.getByRole('button', { name: 'Sort by Cost per piece' }).click()
  await page.getByRole('button', { name: 'Sort by Cost per piece' }).click()
  await shot('product list by cost, highest first', { rows: (await page.locator('tbody tr').allInnerTexts()).map((r) => r.replace(/\s+/g, ' ')) })
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download the list (CSV)' }).click()])
  const csv = fs.readFileSync(await download.path(), 'utf8')
  fs.writeFileSync(path.join(OUT, 'products.csv'), csv)
  log.steps.push({ name: 'product list as CSV', file: 'products.csv', lines: csv.trim().split('\n').slice(0, 3) })
  await page.getByRole('link', { name: 'Table', exact: true }).click()
  await page.locator('[data-testid=how-sure]').waitFor({ timeout: 120000 })
  await productTabs('Table')
}

/** A product's page: its title, header, Results with its questions, Drivers and Recipe. */
async function productTabs(name) {
  await page.waitForTimeout(800)
  await shot(`${name}: header`, { title: await page.title(), header: await text('header.ds-header') })
  await page.getByRole('tab', { name: 'Results' }).click()
  await page.waitForTimeout(500)
  const q = page.locator('[data-testid=questions]')
  await shot(`${name}: results and questions`, { questions: (await q.count()) ? (await q.innerText()).replace(/\s+/g, ' ') : null })
  if (await q.count()) {
    await q.getByRole('button', { name: 'Answer' }).first().click()
    await page.locator('[data-testid=draft-bar]').waitFor({ timeout: 60000 })
    await shot(`${name}: a question answered, in the draft`, { draft: await text('[data-testid=draft-bar]'), questions: (await q.count()) ? (await q.innerText()).replace(/\s+/g, ' ').slice(0, 300) : 'none left' })
    await page.getByRole('button', { name: 'Discard' }).click()
    await page.waitForTimeout(800)
  }
  await page.getByRole('tab', { name: 'Inventory' }).click()
  await page.waitForTimeout(500)
  await shot(`${name}: inventory`, { rows: (await page.locator('.ws-inv-table tbody tr').allInnerTexts()).slice(0, 8).map((r) => r.replace(/\s+/g, ' ')) })
  await page.getByRole('tab', { name: 'Recipe' }).click()
  await page.waitForTimeout(500)
  await shot(`${name}: recipe`, { recipe: (await page.locator('main, body').first().innerText()).split('Recipe').pop().replace(/\s+/g, ' ').slice(0, 700) })
}

/** SAP's own files (pulled earlier) dropped on a fresh company, products built, Bike R10's page and a source link. */
async function sapFiles(dir) {
  await go('/w/records')
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => path.join(dir, f))
  if (!(await page.locator('tr', { hasText: 'A_BillOfMaterialItem' }).count())) {
    for (const f of files) {
      await page.locator('[data-testid=drop-input]').setInputFiles([f])
      await page.locator('tr', { hasText: path.basename(f) }).first().waitFor({ timeout: 600000 })
    }
  }
  await go('/w/products')
  const build = page.getByRole('button', { name: /^From SAP/ })
  if (!(await page.getByRole('link', { name: 'Bike R10', exact: true }).count())) {
    await build.click()
    await page.getByRole('link', { name: 'Bike R10', exact: true }).waitFor({ timeout: 1500000 })
  }
  await page.getByLabel('Find a product by name or code').fill('R10')
  await shot('SAP products searched', { rows: (await page.locator('tbody tr').allInnerTexts()).map((r) => r.replace(/\s+/g, ' ')) })
  await page.getByRole('link', { name: 'Bike R10', exact: true }).click()
  await page.locator('[data-testid=how-sure]').waitFor({ timeout: 120000 })
  await productTabs('Bike R10')
  await page.getByRole('tab', { name: 'Inventory' }).click()
  const link = page.locator('.ws-inv-table tbody a.ds-link').first()
  const label = await link.innerText()
  await link.click()
  await page.getByTestId('file-panel').waitFor({ timeout: 120000 })
  await shot('a source link opens its record', { label, note: (await page.locator('[role=note]').count()) ? await text('[role=note]') : null, file: await text('[data-testid=file-panel] h2') })
}

/** Reports for one product (TR-1, TR-5): the catalogue's state, the left-out statement, and the PACT export. */
async function reports(name) {
  await go('/w/reports')
  const row = (t) => page.locator('tr', { hasText: t }).first()
  await row(`${name}: carbon and cost`).waitFor({ timeout: 120000 })
  await shot('reports catalogue', { header: await text('header.ds-header'), report: (await row(`${name}: carbon and cost`).innerText()).replace(/\s+/g, ' '), pact: (await row(`${name}: PACT`).innerText()).replace(/\s+/g, ' ') })
  await row(`${name}: carbon and cost`).getByRole('button', { name: 'State what is left out' }).click()
  const form = page.locator('[data-testid=left-out-report]')
  await form.getByLabel('Share of the footprint left out %').fill('2')
  await form.getByLabel(/^Why/).fill('no supplier figures for the bought parts yet')
  const [dl] = await Promise.all([page.waitForEvent('download'), form.getByRole('button', { name: 'JSON' }).click()])
  const rep = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'))
  fs.writeFileSync(path.join(OUT, 'product-report.json'), JSON.stringify(rep, null, 2))
  await shot('product report stated and downloaded', { cutOff: rep.goalAndScope?.cutOff ?? null, notCounted: rep.interpretation?.notCounted?.length ?? null })
  await row(`${name}: PACT`).getByRole('button', { name: 'Export' }).click()
  const pact = page.locator('[data-testid=pact-export]')
  await pact.getByRole('button', { name: 'Check and make it' }).click()
  await page.waitForTimeout(1500)
  await shot('PACT asks first', { asked: (await pact.innerText()).replace(/\s+/g, ' ').slice(0, 900) })
  await pact.getByLabel('Fossil carbon in one piece (kg C)').fill('0')
  await pact.getByLabel('IPCC report(s), e.g. AR6').fill('AR6')
  await pact.getByLabel('Standards followed, e.g. ISO14067').fill('ISO14067')
  await pact.getByLabel('Share left out % (if inputs are not counted)').fill('2')
  await pact.getByLabel('Why they are left out').fill('no supplier figures for the bought parts yet')
  await pact.getByRole('button', { name: 'Check and make it' }).click()
  await page.waitForTimeout(1500)
  const got = pact.getByRole('button', { name: 'Download JSON' })
  let doc = null
  if (await got.count()) {
    const [d] = await Promise.all([page.waitForEvent('download'), got.click()])
    doc = JSON.parse(fs.readFileSync(await d.path(), 'utf8'))
    fs.writeFileSync(path.join(OUT, 'pact.json'), JSON.stringify(doc, null, 2))
  }
  await shot('PACT made', { text: (await pact.innerText()).replace(/\s+/g, ' ').slice(0, 500), productIds: doc?.productIds ?? null, id: doc?.id ?? null, exempted: doc?.pcf?.exemptedEmissionsPercent ?? null })
}

/** Records (UI-3: kinds in words, no values count; UI-4: orders grouped by product) and the Books forecast (PER-4). */
async function recordsAndForecast() {
  await go('/w/records')
  await page.locator('[data-testid=coverage]').waitFor({ timeout: 300000 })
  const cov = page.locator('[data-testid=coverage] table').first()
  await shot('records', { rows: (await page.locator('table').first().locator('tbody tr').allInnerTexts()).slice(0, 8).map((r) => r.replace(/\s+/g, ' ')), coverage: (await cov.count()) ? (await cov.innerText()).replace(/\s+/g, ' ').slice(0, 900) : null })
  await go('/books/forecast')
  await page.getByText('By month').first().waitFor({ timeout: 120000 }).catch(() => {})
  const byMonth = page.locator('table', { hasText: 'Month' }).last()
  await shot('books forecast', { year: (await page.getByText(/^Covers \d+ of the 12 months/).count()) ? await text('text=/^Covers \\d+ of the 12 months/') : 'no coverage line', months: (await byMonth.locator('tbody tr').allInnerTexts()).map((r) => r.replace(/\s+/g, ' ')) })
}

/** App-wide words and numbers (LANG-4, LANG-5, UI-1): Carbon's factors by name, Stock's items, the Library's prices. */
async function appWide() {
  const tableAfter = async (heading) => {
    const h = page.locator('h2, h3, [class*=section-label]', { hasText: heading }).first()
    const t = h.locator('xpath=following::table[1]')
    return (await t.count()) ? (await t.locator('tbody tr').allInnerTexts()).slice(0, 8).map((r) => r.replace(/\s+/g, ' ')) : null
  }
  await go('/w/site/carbon')
  await shot('carbon: factors used here', { factors: await tableAfter('Factors used here') })
  await go('/w/site/stock')
  const all = await page.locator('main').first().innerText()
  const at = all.search(/\n\s*Items\s*\n/i)
  await shot('stock: items', { items: at >= 0 ? all.slice(at, at + 700).replace(/\s+/g, ' ') : null })
  await go('/w/library')
  await shot('library', { first: (await page.locator('tbody tr').allInnerTexts()).slice(0, 4).map((r) => r.replace(/\s+/g, ' ')) })
}

/** MOD-1 on screen: SAP's files on a fresh company, FIN228 with each part once and the notes; a flagged BOM's header. */
async function mod1(dir) {
  await go('/w/records')
  if (!(await page.locator('tr', { hasText: 'A_BillOfMaterialItem' }).count())) {
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).map((x) => path.join(dir, x))) {
      await page.locator('[data-testid=drop-input]').setInputFiles([f])
      await page.locator('tr', { hasText: path.basename(f) }).first().waitFor({ timeout: 600000 })
    }
  }
  await go('/w/products')
  if (!(await page.getByRole('link', { name: 'FIN228,MTO,PD,Fifo', exact: true }).count())) {
    await page.getByRole('button', { name: /^From SAP/ }).click()
    await page.getByRole('link', { name: 'FIN228,MTO,PD,Fifo', exact: true }).waitFor({ timeout: 1500000 })
  }
  await page.getByLabel('Find a product by name or code').fill('FG228')
  await shot('FIN228 on the list', { rows: (await page.locator('tbody tr').allInnerTexts()).map((r) => r.replace(/\s+/g, ' ')) })
  for (const name of ['FIN228,MTO,PD,Fifo', 'Bike R10']) {
    await page.getByLabel('Find a product by name or code').fill(name)
    await page.getByRole('link', { name, exact: true }).click()
    await page.locator('[data-testid=how-sure]').waitFor({ timeout: 120000 })
    const header = await text('header.ds-header')
    await page.getByRole('tab', { name: 'Recipe' }).click()
    await page.waitForTimeout(600)
    const notes = page.locator('[data-testid=sap-notes]')
    await shot(`${name}: recipe and SAP notes`, { header, components: (await page.locator('tbody').last().locator('tr').allInnerTexts()).map((r) => r.replace(/\s+/g, ' ')), notes: (await notes.count()) ? (await notes.innerText()).replace(/\s+/g, ' ').slice(0, 1200) : null })
    await go('/w/products')
  }
}

/** The grid region set where the Site warning says (Books, Carbon), the year run, then Site, Reports and Readiness agree. */
async function region(code) {
  await go('/books/carbon')
  const sel = page.locator('label', { hasText: 'eGRID subregion' }).locator('xpath=..').locator('select').first()
  await sel.waitFor({ timeout: 60000 })
  if ((await sel.inputValue()) !== code) {
    await sel.selectOption(code)
    await page.getByRole('button', { name: 'Save', exact: true }).first().click()
    await page.getByText(/saved\./).first().waitFor({ timeout: 60000 })
  }
  await page.getByLabel('From', { exact: true }).fill('2024-01-01')
  await page.getByLabel('To', { exact: true }).fill('2024-12-31')
  await page.getByRole('button', { name: 'Run the emissions' }).click()
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.waitForTimeout(1500)
  await shot(`carbon: region ${code} saved and 2024 run`, { problem: await problem() })
  await go('/w/site')
  await page.locator('h2', { hasText: 'Emissions' }).waitFor({ timeout: 120000 })
  await shot(`site at ${code}`, {
    header: await text('header.ds-header'),
    warning: (await page.locator('.ds-callout[role=status]').count()) ? await text('.ds-callout[role=status]') : null,
    emissions: await section('Emissions'),
  })
  await go('/w/reports')
  const siteRow = page.locator('tr', { hasText: 'Site: emissions, energy and cost' }).first()
  await siteRow.waitFor({ timeout: 120000 })
  await shot(`reports at ${code}`, { siteRow: (await siteRow.innerText()).replace(/\s+/g, ' ') })
  await go('/books/readiness')
  const r = page.locator('tr', { hasText: 'grid subregion' }).first()
  await shot(`readiness at ${code}`, { regionRow: (await r.count()) ? (await r.innerText()).replace(/\s+/g, ' ') : null })
}

try {
  await signIn()
  if (STEPS.has('site')) await site()
  if (STEPS.has('sap')) await sap()
  if (STEPS.has('products')) await products()
  if (STEPS.has('sapfiles')) await sapFiles(arg('files'))
  if (STEPS.has('reports')) await reports(arg('product', 'Table'))
  if (STEPS.has('records')) await recordsAndForecast()
  if (STEPS.has('appwide')) await appWide()
  if (STEPS.has('mod1')) await mod1(arg('files'))
  if (arg('region')) await region(arg('region'))
} catch (e) {
  log.error = String(e?.stack ?? e)
  console.error(e)
  await shot('failed', { problem: await problem().catch(() => null) }).catch(() => {})
} finally {
  fs.writeFileSync(path.join(OUT, 'run-log.json'), JSON.stringify(log, null, 2))
  await browser.close()
}
process.exit(log.error ? 1 : 0)
