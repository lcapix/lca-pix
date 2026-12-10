#!/usr/bin/env node
/**
 * Stage 6 (Reports and Home) on the real screens: signs in with an account a screen check made (its generated sign-in
 * kept in a gitignored env file, never printed), reads Home and the retailer and CDP pack on Reports, and saves a
 * screenshot and the text it checked into --out. Make the company first, e.g. with stage-3-screens-check.mjs --steps
 * site,intake, or with --plant (a new company from one ITAC plant's two real files, cuts accepted with --accept).
 *
 *   node scripts/demo/stage-6-screens-check.mjs --env .env.stage6-screens.local --base http://localhost:3286 --out DIR
 *   node scripts/demo/stage-6-screens-check.mjs --env .env.stage6-tt0355.local --plant TT0355 --accept 8,2 --out DIR
 */
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { confirmIfAsked } from '../uat/confirm.mjs'
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d }
const BASE = arg('base', 'http://localhost:3286')
const OUT = path.resolve(arg('out', 'stage-6-screens-out'))
const ENV_FILE = path.resolve(arg('env', '.env.stage6-screens.local'))
const PREFIX = arg('prefix', 'STAGE_3')
// --plant TT0355 (or GT1003): with no sign-in in the env file yet, sign up a new company on the screen and drop the
// plant's two real ITAC files (corpus/itac) on Records after the site step (NC, SERC Virginia/Carolina); the steps that
// belong to Stage 4's and Stage 5's screens (confirm the tabs, post the energy, build the product from the site, put the
// cuts in the plan, accept some) go through the app's own API with the signed-in person's token. Then Home and the pack are read as below.
const PLANT = arg('plant', null)
const ACCEPT = (arg('accept', '') || '').split(',').filter(Boolean).map(Number)
const CORPUS = path.resolve(arg('corpus', path.join(process.cwd(), '..', 'corpus')))
if (!/\.env[^/]*\.local$/.test(path.basename(ENV_FILE))) throw new Error('--env must be a gitignored .env*.local file')
fs.mkdirSync(OUT, { recursive: true })
const env = fs.existsSync(ENV_FILE) ? Object.fromEntries(fs.readFileSync(ENV_FILE, 'utf8').split('\n').filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2))) : {}
const fresh = !env[`${PREFIX}_EMAIL`]
if (fresh && !PLANT) throw new Error(`no ${PREFIX} sign-in in the env file; give --plant to make a company`)
if (fresh) {
  // A new test account: a generated address on the reserved example domain and a generated password, written to the
  // gitignored env file before use and never printed.
  env[`${PREFIX}_EMAIL`] = `stage6-${crypto.randomBytes(4).toString('hex')}@example.com`
  env[`${PREFIX}_PASSWORD`] = `${crypto.randomBytes(9).toString('base64url')}7a`
  fs.writeFileSync(ENV_FILE, `${PREFIX}_EMAIL=${env[`${PREFIX}_EMAIL`]}\n${PREFIX}_PASSWORD=${env[`${PREFIX}_PASSWORD`]}\n`, { mode: 0o600 })
}
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
const log = []
let n = 0
const shot = async (name, data = {}) => {
  const file = `${String(++n).padStart(2, '0')}-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`
  await page.screenshot({ path: path.join(OUT, file), fullPage: true })
  log.push({ name, file, ...data })
  console.log(name, JSON.stringify(data).slice(0, 1500))
}
const go = async (p) => { await page.goto(BASE + p); await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {}); await page.waitForTimeout(800) }
const words = async (loc) => (await loc.innerText()).replace(/\s+/g, ' ').trim()
/** A call to the app's own API as the signed-in person (the token the screens use). */
const api = (method, p, body) => page.evaluate(async ([method, p, body]) => {
  const res = await fetch(`/api/w${p}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('auth_token')}` }, ...(body ? { body: JSON.stringify(body) } : {}) })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`${method} ${p}: ${json?.error || res.status}`)
  return json
}, [method, p, body])

async function makePlant() {
  await page.goto(BASE + '/auth/signup')
  await page.getByLabel('Your name').fill('Stage six check')
  await page.getByLabel('Email').fill(env[`${PREFIX}_EMAIL`])
  await page.getByLabel('Password', { exact: true }).fill(env[`${PREFIX}_PASSWORD`])
  const asked = Date.now() - 1000
  await page.getByRole('button', { name: 'Create account' }).click()
  // R6.5: the account opens from its emailed link (the local outbox), with its password.
  await confirmIfAsked(page, env[`${PREFIX}_EMAIL`], env[`${PREFIX}_PASSWORD`], { asked })
  const company = page.getByLabel(/company/i)
  if (await company.count()) await company.first().fill(`Stage 6 check ${PLANT}`)
  await page.locator('button.edu-submit').click()
  await page.waitForURL(/\/(home|w\/|w$|books)/, { timeout: 60000 }).catch(() => {})
  await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {})
  await shot('Home of the new company, nothing dropped yet', { main: (await words(page.locator('main'))).slice(0, 1400) })
  const records = path.join(CORPUS, 'itac', `${PLANT}-annual-records.xlsx`)
  const recs = path.join(CORPUS, 'itac', `${PLANT}-recommendations.xlsx`)
  const named = async (name) => {
    for (let i = 0; i < 240; i++) { const f = (await api('GET', '/files')).files.find((x) => x.name === name); if (f) return f; await page.waitForTimeout(500) }
    throw new Error(`${name} never appeared on Records`)
  }
  const confirm = async (id) => {
    const q = (await api('GET', `/files/${id}`)).result.asked.find((x) => x.code === 'confirm_columns')
    if (q) await api('POST', `/files/${id}/answers`, { answers: { confirm_columns: q.proposed } })
  }
  // A new company's first screen is the site step, filled as a person fills it: the region comes before any bill.
  await go('/w/records')
  const step = page.getByRole('region', { name: 'Where is your site?' })
  if (await step.count()) {
    await step.getByLabel('Site name').fill(`ITAC ${PLANT}`)
    await step.getByLabel('State').selectOption({ label: 'North Carolina' })
    await page.waitForTimeout(300)
    await step.getByLabel('Grid region').selectOption('SRVC')
    await step.getByRole('button', { name: 'Save the site' }).click()
    await step.waitFor({ state: 'detached', timeout: 60000 })
  }
  await page.locator('[data-testid=drop-input]').setInputFiles([records])
  const energy = await named(`${PLANT}-annual-records.xlsx › Energy.csv`)
  const production = await named(`${PLANT}-annual-records.xlsx › Production.csv`)
  await confirm(energy.id); await confirm(production.id)
  await api('POST', `/files/${energy.id}/post`, { vendor: 'Utility (the ITAC record does not name it)' })
  await api('POST', '/products', { from: 'site' })
  await go('/w/records')
  await page.locator('[data-testid=drop-input]').setInputFiles([recs])
  const r = await named(path.basename(recs))
  await confirm(r.id)
  await api('POST', `/files/${r.id}/post`, {})
  const plan = await api('GET', '/plan')
  for (const n of ACCEPT) await api('POST', '/plan/status', { id: plan.options.find((o) => o.number === n).id, status: 'approved' })
  log.push({ name: `made ${PLANT}: records and recommendations dropped on Records, cuts accepted`, accepted: ACCEPT })
}

try {
  if (fresh) await makePlant()
  else {
    await page.goto(BASE + '/auth/login')
    await page.getByLabel('Email').fill(env[`${PREFIX}_EMAIL`])
    await page.getByLabel('Password', { exact: true }).fill(env[`${PREFIX}_PASSWORD`])
    await page.getByRole('button', { name: 'Log in' }).click()
    await page.waitForURL(/\/(home|w\/|w$|books)/, { timeout: 60000 })
  }
  await go('/w')
  // Signing in lands on Home.
  await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {})
  await page.waitForTimeout(1500)
  await shot('home after signing in', { url: page.url().replace(BASE, ''), nav: await words(page.getByRole('navigation', { name: 'Main' })), main: (await words(page.locator('main'))).slice(0, 1400) })
  // A product opens on its process (As made), when there are products.
  const product = page.getByTestId('home-products').locator('a.ds-link').first()
  if (await product.count()) {
    await product.click()
    await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {})
    await page.waitForTimeout(1500)
    await shot('a product from Home', { url: page.url().replace(BASE, ''), tab: await page.getByRole('tab', { selected: true }).first().innerText().catch(() => null) })
  }
  await go('/w/reports')
  const pack = page.getByTestId('carbon-pack')
  await pack.waitFor({ timeout: 120000 })
  await shot('the pack on Reports', { pack: (await words(pack)).slice(0, 1500) })
  // One figure's lines open at a time: each figure's, in turn.
  const toggles = pack.getByRole('button', { name: /Show the lines|Hide the lines/ })
  const figures = await toggles.count()
  for (let i = 0; i < figures; i++) {
    if ((await toggles.nth(i).innerText()).includes('Show')) await toggles.nth(i).click()
    await page.waitForTimeout(400)
    const open = pack.locator('table').filter({ hasText: 'Quantity' })
    await toggles.nth(i).scrollIntoViewIfNeeded()
    await shot(`the pack, lines of figure ${i + 1}`, { lines: (await words(open.first())).slice(0, 1500) })
  }
  // The pack's HTML file and each product's report as the person downloads them from Reports, opened as a page.
  const text = (p) => page.evaluate(async (p) => {
    const res = await fetch(`/api/w${p}`, { headers: { Authorization: `Bearer ${localStorage.getItem('auth_token')}` } })
    return { status: res.status, body: await res.text() }
  }, p)
  const opened = async (name, html) => {
    const doc = await page.context().newPage()
    await doc.setContent(html, { waitUntil: 'load' })
    const file = `${String(++n).padStart(2, '0')}-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`
    await doc.screenshot({ path: path.join(OUT, file), fullPage: true })
    const said = (await doc.locator('body').innerText()).replace(/\s+/g, ' ').trim()
    log.push({ name, file, text: said.slice(0, 4000) })
    console.log(name, said.slice(0, 1500))
    await doc.close()
  }
  const packHtml = await text('/reports/pack?format=html')
  if (packHtml.status === 200) await opened('the pack downloaded as HTML', packHtml.body)
  for (const p of (await api('GET', '/products')).products ?? []) {
    const r = await text(`/reports/product/${encodeURIComponent(p.id)}?format=html`)
    if (r.status === 200) await opened(`the product report for ${p.name}`, r.body)
    else log.push({ name: `no product report for ${p.name}`, status: r.status, said: r.body.slice(0, 400) })
  }
} finally {
  fs.writeFileSync(path.join(OUT, 'log.json'), JSON.stringify(log, null, 1))
  await browser.close()
}
