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
    await page.getByRole('button', { name: 'Create account' }).click()
    await page.waitForURL(/onboarding/, { timeout: 60000 })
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
