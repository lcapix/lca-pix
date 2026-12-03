#!/usr/bin/env node
/**
 * Stage 5's screen check, the walk after the drop (scripts/demo/stage-5-drop.mjs): on the real screens, as a person
 * does it, for a test account kept in a gitignored env file (never printed). Records: each tab's reading confirmed, the
 * energy posted with the utility's name; Products: built from the site's production; Records: the recommendations
 * confirmed; Plan: "Put them in the plan", one cut accepted; then Plan's row for that cut, Forecast and the product,
 * each saved as a screenshot with the words it shows.
 *
 *   node scripts/demo/stage-5-walk.mjs --env .env.stage5.local --prefix STAGE5_GT1003 --plant GT1003 --accept 2 --out DIR
 */
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const arg = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d }
const BASE = arg('base', 'http://localhost:3285')
const OUT = path.resolve(arg('out', 'stage-5-screens-out'))
const ENV_FILE = path.resolve(arg('env', '.env.stage5.local'))
const PREFIX = arg('prefix', 'STAGE5_SCREEN')
const PLANT = arg('plant', 'GT1003')
const ACCEPT = Number(arg('accept', '2'))
const VENDOR = 'Utility (the ITAC record does not name it)'
if (!/\.env[^/]*\.local$/.test(path.basename(ENV_FILE))) throw new Error('--env must be a gitignored .env*.local file')
fs.mkdirSync(OUT, { recursive: true })
const env = Object.fromEntries(fs.readFileSync(ENV_FILE, 'utf8').split('\n').filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => l.split(/=(.*)/s).slice(0, 2)))
if (!env[`${PREFIX}_EMAIL`]) throw new Error(`no ${PREFIX} sign-in in the env file`)

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
const words = (t) => t.replace(/\s+/g, ' ').trim()
let n = 0
const shot = async (name, said) => {
  const file = `${PLANT}-${String(++n).padStart(2, '0')}-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`
  await page.screenshot({ path: path.join(OUT, file), fullPage: true })
  console.log(`\n## ${name} (${file})\n${said}`)
}
const go = async (p) => { await page.goto(BASE + p); await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {}); await page.waitForTimeout(1200) }
const row = (name) => page.locator('tr', { hasText: name }).first()
const open = async (name) => {
  await go('/w/records')
  const r = row(name)
  await r.waitFor({ timeout: 60000 })
  const b = r.getByRole('button', { name: /Answer|Open/ })
  if (await b.count()) await b.first().click()
  await page.getByTestId('file-panel').waitFor({ timeout: 60000 })
  const confirm = page.getByRole('button', { name: 'Confirm the reading' })
  if (await confirm.count()) { await confirm.click(); await page.waitForTimeout(2500) }
}

try {
  await page.goto(BASE + '/auth/login')
  await page.getByLabel('Email').fill(env[`${PREFIX}_EMAIL`])
  await page.getByLabel('Password', { exact: true }).fill(env[`${PREFIX}_PASSWORD`])
  await page.getByRole('button', { name: 'Log in' }).click()
  await page.waitForURL(/\/(home|w\/|w$|books)/, { timeout: 60000 })

  // Plan and Forecast before anything is in.
  await go('/w/plan')
  const planEmpty = words(await page.locator('main').innerText()).slice(0, 400)
  await go('/w/forecast')
  await shot('empty company: Plan and Forecast', `Plan: ${planEmpty}\nForecast: ${words(await page.locator('main').innerText()).slice(0, 300)}`)

  // The year's energy: confirmed, then posted with the utility's name.
  await open(`${PLANT}-annual-records.xlsx › Energy.csv`)
  const utility = page.getByLabel(/The utility/)
  if (await utility.count()) {
    await utility.fill(VENDOR)
    await page.getByRole('button', { name: /^Post \d+ rows?$/ }).click()
    await page.getByText(/^Posted\./).first().waitFor({ timeout: 120000 }).catch(() => {})
    await page.waitForTimeout(1500)
  }
  await shot('Records: the energy posted', words(await page.getByTestId('file-panel').innerText()).slice(0, 900))

  // What the site made: confirmed, then the product built from it.
  await open(`${PLANT}-annual-records.xlsx › Production.csv`)
  await shot('Records: production confirmed', words(await page.getByTestId('file-panel').innerText()).slice(0, 600))
  await go('/w/products')
  const build = page.getByRole('button', { name: /^From the site's production/ })
  if (await build.count()) { await build.click(); await page.waitForTimeout(4000) }
  await shot('Products: built from the site', words(await page.locator('main').innerText()).slice(0, 700))

  // The recommendations: confirmed on Records, then put in the plan from Plan's own offer.
  await open(`${PLANT}-recommendations.xlsx`)
  await go('/w/plan')
  const offer = words(await page.locator('main').innerText()).match(/[^.]*recommended cuts, read and confirmed\./)?.[0] ?? '(no offer shown)'
  const put = page.getByRole('button', { name: 'Put them in the plan' })
  if (await put.count()) { await put.click(); await page.waitForTimeout(4000) }
  await shot('Plan: the cuts in the plan', `offer: ${offer}\n${words(await page.locator('main').innerText()).slice(0, 2500)}`)

  // One cut accepted on its row's status, kept after a reload.
  const cut = page.locator('tbody tr').filter({ has: page.locator('td:first-child', { hasText: new RegExp(`^${ACCEPT}$`) }) }).first()
  await cut.locator('select').selectOption('approved')
  await page.waitForTimeout(3000)
  await go('/w/plan')
  const accepted = page.locator('tbody tr').filter({ has: page.locator('td:first-child', { hasText: new RegExp(`^${ACCEPT}$`) }) }).first()
  await accepted.scrollIntoViewIfNeeded()
  await shot(`Plan: cut ${ACCEPT} accepted`, `status: ${await accepted.locator('select option:checked').innerText()}\nrow: ${words(await accepted.innerText()).replace(/Proposed Accepted In progress Done Dropped/, '[status]')}`)

  await go('/w/forecast')
  await shot('Forecast with the accepted cut', words(await page.locator('main').innerText()).slice(0, 1600))

  await go('/w/site')
  await shot('Site', words(await page.locator('main').innerText()).slice(0, 700))
} finally {
  await browser.close()
}
