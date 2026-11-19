#!/usr/bin/env node
/**
 * Stage Z on SAP (plan 08): an empty company, its SAP entities, end to end on the real screens, driven the way a
 * person uses them (clicks and typing; the app's code is not touched). Each step's numbers are read from the app and
 * written to run-log.json with a screenshot, so the run is checked by looking at what it did.
 *
 *   node scripts/demo/stage-z-sap.mjs --sap <dir of SAP OData JSON> --rates <rate card CSV> [--base URL] [--out DIR]
 *
 * --sap    the SAP files: the entities SAP's APIs answer (a pull's or an extract's JSON). The dry run uses
 *          ~/lca/corpus/sap-converted; Stage Z itself uses a source no part of the build has read.
 * --rates  the company's rate card: a CSV with the centre's name in its first column and an hourly rate in a column
 *          named like "Cost per hour" or "Rate"; each centre's Library item ("<centre> time") is rated from it, citing
 *          the file. Never typed into this script.
 * The empty company's sign-in is in .env.stage-z-sap.local (STAGE_Z_SAP_EMAIL, STAGE_Z_SAP_PASSWORD; gitignored).
 */
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d }
const BASE = arg('base', 'http://localhost:3280')
const SAP = path.resolve(arg('sap', path.join(process.cwd(), '..', 'corpus', 'sap-converted')))
const RATES = arg('rates') ? path.resolve(arg('rates')) : null
const OUT = path.resolve(arg('out', 'stage-z-sap-out'))
const env = Object.fromEntries(fs.readFileSync(path.join(process.cwd(), '.env.stage-z-sap.local'), 'utf8').split('\n').filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)))

/** The rate card: centre name -> hourly rate, from the CSV's first column and its rate column. */
function rateCard(file) {
  if (!file) return []
  const [head, ...rows] = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).map((l) => l.split(','))
  const col = head.findIndex((h) => /cost per hour|hourly rate|^rate$/i.test(h.trim()))
  if (col < 0) throw new Error(`${path.basename(file)} has no hourly rate column (Cost per hour, Hourly rate or Rate)`)
  return rows.filter((r) => r[0] && Number(r[col]) >= 0).map((r) => ({ centre: r[0].trim(), value: r[col].trim(), source: `${path.basename(file)}, ${head[col].trim()} (${r[0].trim()})` }))
}

fs.mkdirSync(OUT, { recursive: true })
const log = { started: new Date().toISOString(), base: BASE, sap: SAP, rates: RATES, steps: [], error: null }
const t0 = Date.now()
const browser = await chromium.launch({ channel: 'chrome', headless: !process.argv.includes('--show') })
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
let shot = 0
const step = async (name, data = {}) => {
  const file = `${String(++shot).padStart(2, '0')}-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`
  await page.screenshot({ path: path.join(OUT, file), fullPage: true })
  log.steps.push({ t: (Date.now() - t0) / 1000, name, screenshot: file, ...data })
  console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${name} ${JSON.stringify(data).slice(0, 200)}`)
}
const api = (p) => page.evaluate(async (p) => (await fetch('/api/w' + p, { headers: { Authorization: 'Bearer ' + localStorage.getItem('auth_token') } })).json(), p)
const go = async (p) => { await page.goto(BASE + p); await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(800) }

try {
  await page.goto(BASE + '/auth/login')
  await page.getByLabel('Email').fill(env.STAGE_Z_SAP_EMAIL)
  await page.getByLabel('Password', { exact: true }).fill(env.STAGE_Z_SAP_PASSWORD)
  await page.getByRole('button', { name: 'Log in' }).click()
  await page.waitForURL(/\/(home|w\/)/, { timeout: 20000 })
  await go('/w/products')
  const before = await api('')
  await step('empty company', { products: before.products?.length ?? null, files: (await api('/files')).files.length })

  // Records: every SAP file, dropped as a person drops them.
  await go('/w/records')
  const files = fs.readdirSync(SAP).filter((f) => f.endsWith('.json')).sort().map((f) => path.join(SAP, f))
  await page.locator('[data-testid=drop-input]').setInputFiles(files)
  await page.waitForFunction((n) => document.querySelectorAll('tbody tr').length >= n, files.length, { timeout: 180000 })
  await page.waitForTimeout(1500)
  const read = (await api('/files')).files
  await step('SAP files read', { files: read.map((f) => [f.name, f.kind, f.state, f.layout, f.lines]), notStated: read.filter((f) => f.state !== 'stated').map((f) => f.name) })

  // Products: built from SAP's own entities.
  await go('/w/products')
  await page.getByRole('button', { name: /^From SAP/ }).click()
  await page.waitForFunction(() => document.querySelectorAll('tbody tr').length > 0 && !document.body.innerText.includes('No products yet'), null, { timeout: 60000 })
  await page.waitForTimeout(1000)
  const built = (await api('')).products ?? []
  await step('products from SAP', { products: built.map((p) => [p.name, p.cost, p.kg, p.notCounted]) })

  // Library: each centre's hour rated from the company's rate card, citing it.
  await go('/w/library')
  const lib = (await api('/library')).items
  const rated = []
  for (const r of rateCard(RATES)) {
    const item = lib.find((i) => i.name === `${r.centre} time`)
    if (!item) { rated.push({ centre: r.centre, rated: false, why: 'no such centre in the SAP files' }); continue }
    const card = page.locator('form', { hasText: "Set an item's rate" })
    await card.locator('select').selectOption(item.id)
    await card.getByPlaceholder('Rate ($)').fill(r.value)
    await card.locator('input').nth(1).fill('h')
    await card.getByPlaceholder(/Where it comes from/).fill(r.source)
    await card.getByRole('button', { name: 'Save the rate' }).click()
    await page.getByRole('status').filter({ hasText: `Rate ${Number(r.value)}` }).first().waitFor({ timeout: 20000 }).catch(() => {})
    rated.push({ centre: r.centre, rated: true, value: r.value })
  }
  const unrated = (await api('/library')).items.filter((i) => i.id.startsWith('wc-') && !i.prices.length).map((i) => i.name)
  await step('centres rated', { rated, unrated })

  // The answers: products, the ties against SAP's standard price and centres, jobs, coverage.
  await go('/w/products')
  const after = (await api('')).products ?? []
  const ties = await api('/ties')
  const coverage = await api('/coverage')
  await step('products after rates', { products: after.map((p) => [p.name, p.cost, p.kg, p.notCounted]) })
  await go('/w/records/jobs')
  await step('jobs from released orders', { ties: { items: ties.items, centres: ties.centres }, gaps: coverage.gaps?.map((g) => `${g.centre}|${g.month}|${g.what}`) })
  const first = after.find((p) => p.name === 'Table') ?? after[0]
  if (first) { await go(`/w/products/${first.id}`); await step('a product', { product: first.name }) }
  await go('/w/reports')
  await step('reports')
  // Carbon: SAP's materials carry none; the Library lists the bought items, each "not counted" until the person puts a
  // supplier's figure on it or names its NAICS code (spend-based, EPA's factors). Stage Z does that live.
  await go('/w/library')
  const bought = (await api('/library')).bought ?? []
  await step('library: bought items to count', { bought: bought.map((b) => [b.name, b.products.length, b.factor ? b.factor.rule : 'not counted']) })
} catch (e) {
  log.error = String(e?.stack ?? e)
  console.error(e)
  await step('failed').catch(() => {})
} finally {
  log.finished = new Date().toISOString()
  fs.writeFileSync(path.join(OUT, 'run-log.json'), JSON.stringify(log, null, 2))
  await browser.close()
}
process.exit(log.error ? 1 : 0)
