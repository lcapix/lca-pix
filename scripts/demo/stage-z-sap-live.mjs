#!/usr/bin/env node
/**
 * Stage Z part 2 on SAP (plan 08): the live part, on the real screens, with each pick named on the command line (never
 * in this file), so the run says exactly what was chosen and the app does the rest.
 *
 *   node scripts/demo/stage-z-sap-live.mjs --env .env.stage-z-sandbox.local --base http://localhost:3281 --out DIR [--show]
 *     --rate "Assembly (R10) time=51-2090"     a centre's hour from Library > Public prices, the BLS wage for the SOC
 *     --spend "Frame-R10=336991"               a bought item counted by spend at EPA's factor for the NAICS code
 *     --bill <file> --meter electricity:kWh    a utility bill dropped on Records, its meter added on Records >
 *       [--vendor "Utility name"] [--open-year 2025 ...]  the years opened in the books (Records > Months and history)
 *                                              when the bill is older than them
 *                     Utilities, its vendor named on Records > Bills and payments (when the
 *                                              bill names none), and the held bill approved on Records > Documents
 *     --grid-region US --run-emissions 2024-01-01:2024-12-31   the facility's eGRID region (Site > Carbon), then the
 *                                              period's emissions run there
 * --rate and --spend repeat. Every step is a screenshot and a line in run-log.json.
 */
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'

const all = (k) => process.argv.flatMap((a, i) => (a === `--${k}` ? [process.argv[i + 1]] : []))
const arg = (k, d) => all(k)[0] ?? d
const BASE = arg('base', 'http://localhost:3281')
const OUT = path.resolve(arg('out', 'stage-z-sap-live-out'))
const ENV_FILE = path.resolve(arg('env', '.env.stage-z-sandbox.local'))
const pair = (s) => { const i = s.lastIndexOf('='); return [s.slice(0, i).trim(), s.slice(i + 1).trim()] }
const RATES = all('rate').map(pair), SPEND = all('spend').map(pair)
const BILL = arg('bill') ? path.resolve(arg('bill')) : null
const [SERVICE, UNIT] = (arg('meter', 'electricity:kWh')).split(':')
const VENDOR = arg('vendor')
const OPEN_YEARS = all('open-year')
const GRID = arg('grid-region'), RUN = arg('run-emissions')
if (!/\.env[^/]*\.local$/.test(path.basename(ENV_FILE))) throw new Error('--env must be a gitignored .env*.local file')
const env = Object.fromEntries(fs.readFileSync(ENV_FILE, 'utf8').split('\n').filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)))

fs.mkdirSync(OUT, { recursive: true })
const log = { started: new Date().toISOString(), base: BASE, picks: { rates: RATES, spend: SPEND, bill: BILL && path.basename(BILL), meter: `${SERVICE} ${UNIT}` }, steps: [], error: null }
const t0 = Date.now()
const browser = await chromium.launch({ channel: 'chrome', headless: !process.argv.includes('--show') })
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
let shot = 0
const step = async (name, data = {}) => {
  const file = `${String(++shot).padStart(2, '0')}-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase().slice(0, 60)}.png`
  await page.screenshot({ path: path.join(OUT, file), fullPage: true })
  log.steps.push({ t: (Date.now() - t0) / 1000, name, screenshot: file, ...data })
  console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${name} ${JSON.stringify(data).slice(0, 240)}`)
}
const go = async (p) => { await page.goto(BASE + p); await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {}); await page.waitForTimeout(600) }
const ALERT = '.ds-callout[role=alert], [role=alert].ds-callout, span[role=alert]'
const problem = async () => { const a = page.locator(ALERT); return (await a.count()) ? (await a.first().innerText()).trim() || null : null }

try {
  await page.goto(BASE + '/auth/login')
  await page.getByLabel('Email').fill(env.STAGE_Z_SAP_EMAIL)
  await page.getByLabel('Password', { exact: true }).fill(env.STAGE_Z_SAP_PASSWORD)
  await page.getByRole('button', { name: 'Log in' }).click()
  await page.waitForURL(/\/(home|w\/)/, { timeout: 60000 })

  // Centres: the BLS wage for the occupation named, saved as the centre's hourly rate (Library > Public prices).
  for (const [item, soc] of RATES) {
    await go('/w/library/public-prices')
    const form = page.locator('form', { hasText: 'Wages (US BLS' })
    await form.getByLabel('SOC code').fill(soc)
    await form.getByRole('button', { name: 'Look up' }).click()
    await form.getByText(/\$\/hr/).first().waitFor({ timeout: 60000 })
    const answer = (await form.locator('strong').nth(1).innerText().catch(() => '')).trim()
    const said = (await form.locator('span').filter({ hasText: /from/ }).first().innerText().catch(() => '')).trim()
    await form.locator('select').last().selectOption({ label: item })
    await form.getByRole('button', { name: 'Save as its rate' }).click()
    await form.getByText(/took it in a new version/).first().waitFor({ timeout: 120000 })
    await step(`rate ${item}`, { soc, answer, source: said, saved: (await form.getByText(/took it in a new version/).first().innerText()).trim(), problem: await problem() })
  }

  // Bought items: counted by spend at EPA's factor for the NAICS code named (Library).
  for (const [item, naics] of SPEND) {
    await go('/w/library')
    const form = page.locator('form', { hasText: 'Count an item by its spend' })
    await form.locator('select').selectOption({ label: item })
    await form.getByPlaceholder('NAICS (6 digits)').fill(naics)
    await form.getByRole('button', { name: 'Count it by spend' }).click()
    await page.getByText(/Spend-based factor/).first().waitFor({ timeout: 120000 })
    await step(`spend ${item}`, { naics, saved: (await page.getByText(/Spend-based factor/).first().innerText()).trim(), problem: await problem() })
  }

  if (BILL) {
    // The bill, as a person drops it; its meter; then the held bill reviewed and approved. A step already done (the
    // file in, the meter there) is not done twice.
    await go('/w/records')
    if (!(await page.getByText(path.basename(BILL)).count())) {
      await page.locator('[data-testid=drop-input]').setInputFiles([BILL])
      await page.getByText(path.basename(BILL)).first().waitFor({ timeout: 120000 })
      await page.waitForTimeout(1500)
      await step('bill dropped', { file: path.basename(BILL), problem: await problem() })
    }

    await go('/w/records/utilities')
    const hasMeter = (await page.getByRole('cell', { name: new RegExp(`^${SERVICE}`) }).count()) > 0
    const add = page.locator('form', { hasText: 'Add a meter' })
    if (!hasMeter) {
    const facility = add.getByLabel('Facility')
    const options = await facility.locator('option').evaluateAll((os) => os.map((o) => [o.value, o.textContent]))
    const first = options.find(([v]) => v)
    if (!first) throw new Error('no facility to add the meter to')
    await facility.selectOption(first[0])
    await add.getByLabel('Service').selectOption(SERVICE)
    await add.getByLabel('Unit the bill reads in').fill(UNIT)
    await add.getByRole('button', { name: 'Add the meter' }).click()
    await page.getByText('Meter added.').first().waitFor({ timeout: 60000 })
    await step('meter added', { facility: first[1], service: SERVICE, unit: UNIT })
    }

    // The utility, when the bill does not name it: a vendor the person names (Records > Bills and payments).
    if (VENDOR) {
      await go('/w/records/bills')
      if (!(await page.getByRole('cell', { name: VENDOR, exact: true }).count())) {
        const form = page.locator('form', { hasText: 'Add a vendor' })
        await form.getByLabel('Name', { exact: true }).fill(VENDOR)
        await form.getByRole('button', { name: 'Add the vendor' }).click()
        await page.getByText(`${VENDOR} added.`).first().waitFor({ timeout: 60000 })
        await step('vendor added', { vendor: VENDOR })
      }
    }

    // Older records need their year in the books: opened as a person does, the year before the earliest each time.
    for (const year of OPEN_YEARS) {
      await go('/w/records/history')
      const open = page.getByRole('button', { name: `Open ${year}, for older records` })
      if (!(await open.count())) { await step(`year ${year} not offered`, { offered: (await page.getByRole('button', { name: /^Open \d{4}/ }).allInnerTexts()) }); continue }
      await open.click()
      await page.getByRole('button', { name: `Open ${Number(year) - 1}, for older records` }).waitFor({ timeout: 60000 })
      await step(`year ${year} opened`, { problem: await problem() })
    }

    // The row's own Review button (named "Review <file>"), not the Review queue tab.
    await go('/w/records/documents')
    await page.getByRole('button', { name: `Review ${path.basename(BILL)}` }).click()
    await page.getByLabel('Meter', { exact: true }).waitFor({ timeout: 60000 })
    const vendor = page.getByRole('button', { name: 'Add them as a vendor' })
    if (await vendor.count()) { await vendor.click(); await page.waitForTimeout(1500) }
    const before = (await page.locator('[id^=approve-why-]').first().innerText().catch(() => '')).trim()
    if (VENDOR) await page.getByLabel('Vendor', { exact: true }).selectOption({ label: VENDOR })
    const meter = page.getByLabel('Meter', { exact: true })
    const mopts = await meter.locator('option').evaluateAll((os) => os.map((o) => o.value).filter(Boolean))
    await meter.selectOption(mopts[0])
    await step('bill under review', { beforeChoosing: before, problem: await problem() })
    // Explicit Save, then Approve and post (V2's review: nothing is saved by choosing, nothing posted by saving).
    const save = page.getByRole('button', { name: 'Save', exact: true })
    if (await save.isEnabled()) { await save.click(); await page.waitForFunction(() => /Posts it to the books|A check holds it back/.test(document.body.innerText), null, { timeout: 60000 }) }
    const why = (await page.locator('[id^=approve-why-]').first().innerText()).trim()
    const approve = page.getByRole('button', { name: 'Approve and post' })
    if (!(await approve.isEnabled())) throw new Error(`Approve and post is held back: ${why} ${(await page.locator('[role=alert], .ds-callout').allInnerTexts()).join(' | ').slice(0, 400)}`)
    await approve.click()
    // The review's own line ("Approved: utility bill ... posted."), or the problem it shows instead.
    await page.waitForFunction(() => /Approved: utility bill[^\n]*posted/.test(document.body.innerText) || document.querySelectorAll('[role=alert]').length > 1 || !!document.querySelector('.ds-callout[role=alert]'), null, { timeout: 120000 })
    const posted = page.getByText(/Approved: utility bill[^\n]*posted/)
    if (!(await posted.count())) throw new Error(`Approve and post did not post: ${(await page.locator('[role=alert]').allInnerTexts()).filter((t) => t.trim()).join(' | ').slice(0, 500)}`)
    await step('bill approved', { said: (await posted.first().innerText()).trim() })
  }
  if (GRID || RUN) {
    await go('/w/site/carbon')
    if (GRID) {
      const region = page.getByLabel('eGRID subregion').first()
      await region.selectOption(GRID)
      const form = page.locator('div').filter({ has: region }).filter({ has: page.getByRole('button', { name: 'Save', exact: true }) }).last()
      await form.getByRole('button', { name: 'Save', exact: true }).click()
      await page.getByText(new RegExp(`eGRID ${GRID}\\b`)).first().waitFor({ timeout: 60000 })
      await step(`grid region ${GRID}`, { problem: await problem() })
    }
    if (RUN) {
      const [from, to] = RUN.split(':')
      await page.getByLabel('From', { exact: true }).fill(from)
      await page.getByLabel('To', { exact: true }).fill(to)
      await page.getByRole('button', { name: 'Run the emissions' }).click()
      await page.waitForFunction(() => /posted|Nothing to post|ran/i.test([...document.querySelectorAll('[role=status], .ds-saved')].map((e) => e.textContent).join(' ')) || !!document.querySelector('.ds-callout[role=alert]'), null, { timeout: 120000 }).catch(() => {})
      await page.waitForTimeout(1500)
      await step(`emissions ${from} to ${to}`, { said: (await page.locator('[role=status], .ds-saved').allInnerTexts()).join(' | ').slice(0, 300), problem: await problem() })
    }
  }
} catch (e) {
  log.error = String(e?.stack ?? e)
  console.error(e)
  await step('failed', { problem: await problem().catch(() => null) }).catch(() => {})
} finally {
  log.finished = new Date().toISOString()
  fs.writeFileSync(path.join(OUT, 'run-log.json'), JSON.stringify(log, null, 2))
  await browser.close()
}
process.exit(log.error ? 1 : 0)
