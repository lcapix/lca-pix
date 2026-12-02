#!/usr/bin/env node
/**
 * Stage 3 (the joins) on the real screens, from an empty company and real files. The first run signs up a new account
 * and keeps its generated sign-in in the gitignored env file (never printed); later runs sign in with it. Each --steps
 * part reads its screens and saves a screenshot and the text it checked into --out.
 *
 *   node scripts/demo/stage-3-screens-check.mjs --env .env.stage-3.local --base http://localhost:3281 --out DIR --steps site
 */
import { chromium } from 'playwright'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d }
const BASE = arg('base', 'http://localhost:3281')
const OUT = path.resolve(arg('out', 'stage-3-screens-out'))
const ENV_FILE = path.resolve(arg('env', '.env.stage-3.local'))
const STEPS = new Set(arg('steps', 'site').split(','))
const COMPANY = arg('company', 'Stage 3 check company')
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
const text = async (sel) => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim()

async function signIn() {
  const env = fs.existsSync(ENV_FILE) ? Object.fromEntries(fs.readFileSync(ENV_FILE, 'utf8').split('\n').filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2))) : {}
  if (!env.STAGE_3_EMAIL || !env.STAGE_3_PASSWORD) {
    // A new test account for this check: a generated address on the reserved example domain and a generated password,
    // written to the gitignored env file before use and never printed.
    env.STAGE_3_EMAIL = `stage3-${crypto.randomBytes(4).toString('hex')}@example.com`
    env.STAGE_3_PASSWORD = `${crypto.randomBytes(9).toString('base64url')}7a`
    fs.writeFileSync(ENV_FILE, `STAGE_3_EMAIL=${env.STAGE_3_EMAIL}\nSTAGE_3_PASSWORD=${env.STAGE_3_PASSWORD}\n`, { mode: 0o600 })
    await page.goto(BASE + '/auth/signup')
    await page.getByLabel('Your name').fill('Stage three check')
    await page.getByLabel('Email').fill(env.STAGE_3_EMAIL)
    await page.getByLabel('Password', { exact: true }).fill(env.STAGE_3_PASSWORD)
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

try {
  await signIn()
  if (STEPS.has('site')) await site()
} catch (e) {
  log.error = String(e?.stack ?? e)
  await page.screenshot({ path: path.join(OUT, 'error.png'), fullPage: true }).catch(() => {})
  console.error(log.error)
} finally {
  fs.writeFileSync(path.join(OUT, 'log.json'), JSON.stringify(log, null, 2))
  await browser.close()
}
