#!/usr/bin/env node
/**
 * Stage 5's screen check: drops real files on Records the way a person does (the page's own file input), for a test
 * account whose sign-in is kept in a gitignored env file (never printed). The rest of the walk (confirming, posting,
 * Plan, Forecast, the product) is done on the screens themselves.
 *
 *   node scripts/demo/stage-5-drop.mjs --env .env.stage5.local --prefix STAGE5_SCREEN --base http://localhost:3285 \
 *     --out DIR ../corpus/itac/TT0355-annual-records.xlsx ../corpus/itac/TT0355-recommendations.xlsx
 *
 * With --signup NAME --company COMPANY and no sign-in under --prefix yet, it signs up a new test account first (a
 * generated address on the reserved example domain and a generated password, written to the env file before use).
 */
import { chromium } from 'playwright'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { confirmIfAsked } from '../uat/confirm.mjs'

const args = process.argv.slice(2)
const arg = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d }
const BASE = arg('base', 'http://localhost:3285')
const OUT = path.resolve(arg('out', 'stage-5-screens-out'))
const ENV_FILE = path.resolve(arg('env', '.env.stage5.local'))
const PREFIX = arg('prefix', 'STAGE5_SCREEN')
const SIGNUP = arg('signup', null)
const COMPANY = arg('company', null)
const SITE = arg('site', null)
const flags = new Set(['base', 'out', 'env', 'prefix', 'signup', 'company', 'site', 'state', 'region'])
const files = args.filter((a, i) => !a.startsWith('--') && !flags.has(args[i - 1]?.replace(/^--/, ''))).map((f) => path.resolve(f))
if (!/\.env[^/]*\.local$/.test(path.basename(ENV_FILE))) throw new Error('--env must be a gitignored .env*.local file')
for (const f of files) if (!fs.existsSync(f)) throw new Error(`no file ${f}`)
fs.mkdirSync(OUT, { recursive: true })

const env = Object.fromEntries(fs.readFileSync(ENV_FILE, 'utf8').split('\n').filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => l.split(/=(.*)/s).slice(0, 2)))
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
try {
  let email = env[`${PREFIX}_EMAIL`], password = env[`${PREFIX}_PASSWORD`]
  if (!email || !password) {
    if (!SIGNUP || !COMPANY) throw new Error(`no ${PREFIX} sign-in in the env file (give --signup and --company to make one)`)
    email = `stage5-${crypto.randomBytes(4).toString('hex')}@example.com`
    password = `${crypto.randomBytes(9).toString('base64url')}7a`
    fs.appendFileSync(ENV_FILE, `\n${PREFIX}_EMAIL=${email}\n${PREFIX}_PASSWORD=${password}\n`)
    await page.goto(BASE + '/auth/signup')
    await page.getByLabel('Your name').fill(SIGNUP)
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Password', { exact: true }).fill(password)
    const asked = Date.now() - 1000
    await page.getByRole('button', { name: 'Create account' }).click()
    // R6.5: the account opens from its emailed link (the local outbox), with its password.
    await confirmIfAsked(page, email, password, { asked })
    const company = page.getByLabel(/company/i)
    if (await company.count()) await company.first().fill(COMPANY)
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.waitForURL(/\/(home|w\/|w$|books)/, { timeout: 60000 }).catch(() => {})
    console.log('signed up a new test account for', COMPANY)
  } else {
    await page.goto(BASE + '/auth/login')
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Password', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'Log in' }).click()
    await page.waitForURL(/\/(home|w\/|w$|books)/, { timeout: 60000 })
  }
  await page.goto(BASE + '/w/records')
  await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {})
  // A new company's first screen is the site step: with --site NAME --state STATE --region CODE it is filled as a
  // person fills it (the region comes before any bill).
  const step = page.getByRole('region', { name: 'Where is your site?' })
  if (SITE && (await step.count())) {
    await step.getByLabel('Site name').fill(SITE)
    await step.getByLabel('State').selectOption({ label: arg('state', 'North Carolina') })
    await page.waitForTimeout(300)
    await step.getByLabel('Grid region').selectOption(arg('region', 'SRVC'))
    await step.getByRole('button', { name: 'Save the site' }).click()
    await step.waitFor({ state: 'detached', timeout: 60000 })
    console.log('saved the site', SITE)
  }
  const input = page.locator('[data-testid=drop-input]')
  await input.waitFor({ state: 'attached', timeout: 60000 })
  for (const f of files) {
    await input.setInputFiles([f])
    await page.locator('tr', { hasText: path.basename(f) }).first().waitFor({ timeout: 120000 })
    await page.waitForTimeout(1000)
    console.log('dropped', path.basename(f))
  }
  await page.screenshot({ path: path.join(OUT, `records-after-drop-${Date.now()}.png`), fullPage: true })
} finally {
  await browser.close()
}
