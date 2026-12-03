#!/usr/bin/env node
/**
 * Stage 6 (Reports and Home) on the real screens: signs in with an account a screen check made (its generated sign-in
 * kept in a gitignored env file, never printed), reads Home and the retailer and CDP pack on Reports, and saves a
 * screenshot and the text it checked into --out. Make the company first, e.g. with stage-3-screens-check.mjs --steps
 * site,intake.
 *
 *   node scripts/demo/stage-6-screens-check.mjs --env .env.stage6-screens.local --base http://localhost:3286 --out DIR
 */
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d }
const BASE = arg('base', 'http://localhost:3286')
const OUT = path.resolve(arg('out', 'stage-6-screens-out'))
const ENV_FILE = path.resolve(arg('env', '.env.stage6-screens.local'))
const PREFIX = arg('prefix', 'STAGE_3')
if (!/\.env[^/]*\.local$/.test(path.basename(ENV_FILE))) throw new Error('--env must be a gitignored .env*.local file')
fs.mkdirSync(OUT, { recursive: true })
const env = Object.fromEntries(fs.readFileSync(ENV_FILE, 'utf8').split('\n').filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)))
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
try {
  await page.goto(BASE + '/auth/login')
  await page.getByLabel('Email').fill(env[`${PREFIX}_EMAIL`])
  await page.getByLabel('Password', { exact: true }).fill(env[`${PREFIX}_PASSWORD`])
  await page.getByRole('button', { name: 'Log in' }).click()
  await page.waitForURL(/\/(home|w\/|w$|books)/, { timeout: 60000 })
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
  const show = pack.getByRole('button', { name: 'Show the lines' })
  for (let i = 0; i < await show.count(); i++) { await show.nth(0).click(); await page.waitForTimeout(300) }
  await shot('the pack with its lines', { lines: (await words(pack)).slice(0, 2500) })
} finally {
  fs.writeFileSync(path.join(OUT, 'log.json'), JSON.stringify(log, null, 1))
  await browser.close()
}
