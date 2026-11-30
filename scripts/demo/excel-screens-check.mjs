#!/usr/bin/env node
/**
 * The Excel fixes on the real screens (2026-11-30): a bill log dropped on Records, its columns confirmed with the
 * proposal, "Post N bills"; a workbook of tabs dropped, each tab a record; Products, "From BOMs and routings", built from
 * the tabs. Signs in from a gitignored .env*.local file (never printed). Screenshots and numbers in --out.
 *
 *   node scripts/demo/excel-screens-check.mjs --env .env.<name>.local --base http://localhost:3281 --out DIR
 */
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d }
const BASE = arg('base', 'http://localhost:3281')
const OUT = path.resolve(arg('out', 'excel-screens-out'))
const ENV_FILE = path.resolve(arg('env', '.env.stage-z-recorded.local'))
if (!/\.env[^/]*\.local$/.test(path.basename(ENV_FILE))) throw new Error('--env must be a gitignored .env*.local file')
const env = Object.fromEntries(fs.readFileSync(ENV_FILE, 'utf8').split('\n').filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)))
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
  console.log(name, JSON.stringify(data).slice(0, 300))
}
const go = async (p) => { await page.goto(BASE + p); await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {}); await page.waitForTimeout(800) }
const problem = async () => ((await page.locator('.ds-callout[role=alert]').count()) ? (await page.locator('.ds-callout[role=alert]').first().innerText()).trim() : null)

try {
  await page.goto(BASE + '/auth/login')
  await page.getByLabel('Email').fill(env.STAGE_Z_SAP_EMAIL)
  await page.getByLabel('Password', { exact: true }).fill(env.STAGE_Z_SAP_PASSWORD)
  await page.getByRole('button', { name: 'Log in' }).click()
  await page.waitForURL(/\/(home|w\/)/, { timeout: 60000 })

  // The bill log: dropped, its columns confirmed with the proposal, posted a bill a row.
  // A step already done (the file in, from an earlier run) is not done twice; a drop opens the file's panel itself.
  await go('/w/records')
  const row = page.locator('tr', { hasText: path.basename(BILLS) }).first()
  if (!(await row.count())) await page.locator('[data-testid=drop-input]').setInputFiles([BILLS])
  await row.waitFor({ timeout: 120000 })
  await shot('bill log dropped', { state: (await row.innerText()).replace(/\s+/g, ' ') })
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
    await shot('bill log confirmed: post step', { button: await postButton.innerText(), problem: await problem() })
    await postButton.click()
    await postedLine.first().waitFor({ timeout: 120000 })
  }
  await shot('bills posted', { said: (await postedLine.first().innerText()).trim(), problem: await problem() })

  // The workbook: every tab its own record.
  await go('/w/records')
  if (!(await page.locator('tr', { hasText: 'odoo-demo-exports-as-tabs.xlsx' }).count())) await page.locator('[data-testid=drop-input]').setInputFiles([BOOK])
  await page.locator('tr', { hasText: 'odoo-demo-exports-as-tabs.xlsx › work_center_time_logs.csv' }).first().waitFor({ timeout: 120000 })
  const rows = await page.locator('tr', { hasText: 'odoo-demo-exports-as-tabs.xlsx' }).allInnerTexts()
  await shot('workbook dropped: one record a tab', { rows: rows.map((r) => r.replace(/\s+/g, ' ').slice(0, 140)) })

  // Products from the tabs.
  await go('/w/products')
  await page.getByRole('button', { name: 'From BOMs and routings' }).click()
  const pick = async (label, tab) => {
    const sel = page.locator('label', { hasText: label }).locator('select')
    const value = await sel.locator('option', { hasText: `› ${tab}.csv` }).getAttribute('value')
    await sel.selectOption(value)
  }
  await pick('BOMs', 'bills_of_materials'); await pick('Operations', 'operations'); await pick('Work centre rates', 'work_centers'); await pick('Item prices', 'products')
  await shot('builder: files chosen by kind')
  await page.getByRole('button', { name: 'Make the product' }).click()
  await page.getByRole('link', { name: 'Table', exact: true }).waitFor({ timeout: 120000 })
  const table = (await page.locator('tr', { has: page.getByRole('link', { name: 'Table', exact: true }) }).innerText()).replace(/\s+/g, ' ')
  await shot('products built from the tabs', { table, problem: await problem() })
} catch (e) {
  log.error = String(e?.stack ?? e)
  console.error(e)
  await shot('failed', { problem: await problem().catch(() => null) }).catch(() => {})
} finally {
  fs.writeFileSync(path.join(OUT, 'run-log.json'), JSON.stringify(log, null, 2))
  await browser.close()
}
process.exit(log.error ? 1 : 0)
