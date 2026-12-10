#!/usr/bin/env node
/**
 * Stage Z on SAP (plan 08): an empty company, its SAP entities, end to end on the real screens, driven the way a
 * person uses them (clicks and typing; the app's code is not touched). Each step's numbers are read from the app and
 * written to run-log.json with a screenshot (and the full answers as JSON beside it), so the run is checked by looking
 * at what it did.
 *
 *   node scripts/demo/stage-z-sap.mjs --sap <dir> [--rates <csv>]          drop SAP files (the dry run)
 *   node scripts/demo/stage-z-sap.mjs --pull [--orders-from YYYY-MM-DD]    "Pull from SAP" (the server's SAP connection)
 *   node scripts/demo/stage-z-sap.mjs --readback [--products "A,B"]       read everything back; changes nothing
 *   common: [--base URL] [--out DIR] [--env FILE] [--signup "Company"] [--show]
 *
 * --sap      the SAP files: the entities SAP's APIs answer (a pull's or an extract's JSON).
 * --pull     the Records screen's "Pull from SAP"; the server pulls with the secrets it was started with. Orders come
 *            from --orders-from, or the screen's own default (12 months back).
 * --rates    the company's rate card: a CSV with the centre's name in its first column and an hourly rate in a column
 *            named like "Cost per hour" or "Rate"; each centre's Library item ("<centre> time") is rated from it,
 *            citing the file. Never typed into this script.
 * --readback after the live part: products, ties, coverage, Library, Site, Plan, Forecast, Reports, and the pages of
 *            the products named in --products.
 * --env      the company's sign-in (STAGE_Z_SAP_EMAIL, STAGE_Z_SAP_PASSWORD), a gitignored .env*.local file
 *            (default .env.stage-z-sap.local). With --signup and no sign-in in it yet, a test sign-in is made, written
 *            there (never printed), and the company is created through the real sign-up and onboarding screens.
 */
import { chromium } from 'playwright'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { confirmIfAsked } from '../uat/confirm.mjs'

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d }
const has = (k) => process.argv.includes(`--${k}`)
const BASE = arg('base', 'http://localhost:3280')
const MODE = has('readback') ? 'readback' : has('pull') ? 'pull' : 'files'
const SAP = path.resolve(arg('sap', path.join(process.cwd(), '..', 'corpus', 'sap-converted')))
const RATES = arg('rates') ? path.resolve(arg('rates')) : null
const OUT = path.resolve(arg('out', 'stage-z-sap-out'))
const ENV_FILE = path.resolve(arg('env', '.env.stage-z-sap.local'))
const SIGNUP = arg('signup')
const ORDERS_FROM = arg('orders-from')
const NAMED = (arg('products', '') || '').split(',').map((s) => s.trim()).filter(Boolean)
const LONG = 60 * 60 * 1000

if (!/\.env[^/]*\.local$/.test(path.basename(ENV_FILE))) throw new Error('--env must be a gitignored .env*.local file')
const readEnv = () => (fs.existsSync(ENV_FILE) ? Object.fromEntries(fs.readFileSync(ENV_FILE, 'utf8').split('\n').filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2))) : {})
let env = readEnv()
let made = false
if (!env.STAGE_Z_SAP_EMAIL) {
  if (!SIGNUP) throw new Error(`${path.basename(ENV_FILE)} has no sign-in: pass --signup "<company>" to create the company`)
  fs.writeFileSync(ENV_FILE, `STAGE_Z_SAP_EMAIL=stage-z-sap-${crypto.randomBytes(4).toString('hex')}@lcapix.test\nSTAGE_Z_SAP_PASSWORD=${crypto.randomBytes(15).toString('base64url')}\n`, { mode: 0o600 })
  env = readEnv(); made = true
}

/** The rate card: centre name -> hourly rate, from the CSV's first column and its rate column. */
function rateCard(file) {
  if (!file) return []
  const [head, ...rows] = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).map((l) => l.split(','))
  const col = head.findIndex((h) => /cost per hour|hourly rate|^rate$/i.test(h.trim()))
  if (col < 0) throw new Error(`${path.basename(file)} has no hourly rate column (Cost per hour, Hourly rate or Rate)`)
  return rows.filter((r) => r[0] && Number(r[col]) >= 0).map((r) => ({ centre: r[0].trim(), value: r[col].trim(), source: `${path.basename(file)}, ${head[col].trim()} (${r[0].trim()})` }))
}

fs.mkdirSync(OUT, { recursive: true })
const log = { started: new Date().toISOString(), mode: MODE, base: BASE, sap: MODE === 'files' ? SAP : null, rates: RATES, steps: [], error: null }
const t0 = Date.now()
const browser = await chromium.launch({ channel: 'chrome', headless: !has('show') })
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
let shot = 0
const step = async (name, data = {}, full) => {
  const n = String(++shot).padStart(2, '0'), slug = name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()
  await page.screenshot({ path: path.join(OUT, `${n}-${slug}.png`), fullPage: true })
  if (full !== undefined) fs.writeFileSync(path.join(OUT, `${n}-${slug}.json`), JSON.stringify(full, null, 2))
  log.steps.push({ t: (Date.now() - t0) / 1000, name, screenshot: `${n}-${slug}.png`, ...(full !== undefined ? { answers: `${n}-${slug}.json` } : {}), ...data })
  console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${name} ${JSON.stringify(data).slice(0, 300)}`)
}
const api = (p) => page.evaluate(async (p) => { const r = await fetch('/api/w' + p, { headers: { Authorization: 'Bearer ' + localStorage.getItem('auth_token') } }); return r.json() }, p)
const go = async (p) => { await page.goto(BASE + p, { timeout: LONG }); await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {}); await page.waitForTimeout(800) }
const summary = (products) => ({
  products: products.length,
  costed: products.filter((p) => Number(p.cost) > 0).length,
  withCarbon: products.filter((p) => Number(p.kg) > 0).length,
  withNotCounted: products.filter((p) => (Array.isArray(p.notCounted) ? p.notCounted.length : Number(p.notCounted)) > 0).length,
  first: products.slice(0, 10).map((p) => [p.name, p.cost, p.kg]),
})
/** Waits for an action on the screen to finish: the line it says when done, or the problem it shows. */
// The app's own problem callout (not Next's route announcer, which is also an alert).
const ALERT = '.ds-callout[role=alert]'
const settle = (done) => page.waitForFunction(([src, sel]) => new RegExp(src).test(document.body.innerText) || !!document.querySelector(sel), [done.source, ALERT], { timeout: LONG })
const problem = async () => (await page.locator(ALERT).count()) ? (await page.locator(ALERT).first().innerText()).trim() : null

try {
  if (made) {
    // The empty company, made through the real screens.
    await page.goto(BASE + '/auth/signup')
    await page.getByLabel('Your name').fill('Stage Z')
    await page.getByLabel('Email').fill(env.STAGE_Z_SAP_EMAIL)
    await page.getByLabel('Password', { exact: true }).fill(env.STAGE_Z_SAP_PASSWORD)
    const asked = Date.now() - 1000
    await page.getByRole('button', { name: 'Create account' }).click()
    // R6.5: the account opens from its emailed link (the local outbox), with its password.
    await confirmIfAsked(page, env.STAGE_Z_SAP_EMAIL, env.STAGE_Z_SAP_PASSWORD, { asked })
    const name = page.getByLabel('Full name')
    if (!(await name.inputValue())) await name.fill('Stage Z')
    await page.getByLabel(/^Company/).fill(SIGNUP)
    await page.getByRole('button', { name: /^Continue/ }).click()
    await page.waitForURL(/\/(home|w\/)/, { timeout: 60000 })
  } else {
    await page.goto(BASE + '/auth/login')
    await page.getByLabel('Email').fill(env.STAGE_Z_SAP_EMAIL)
    await page.getByLabel('Password', { exact: true }).fill(env.STAGE_Z_SAP_PASSWORD)
    await page.getByRole('button', { name: 'Log in' }).click()
    await page.waitForURL(/\/(home|w\/)/, { timeout: 60000 })
  }

  if (MODE !== 'readback') {
    await go('/w/products')
    const before = await api('')
    await step(made ? 'empty company, signed up' : 'company', { products: before.products?.length ?? null, files: (await api('/files')).files.length })

    if (MODE === 'pull') {
      // Records: "Pull from SAP", as a person presses it; orders from the date on the screen.
      await go('/w/records')
      const from = page.getByLabel('SAP orders planned from')
      if (ORDERS_FROM) await from.fill(ORDERS_FROM)
      const ordersFrom = await from.inputValue()
      await page.getByRole('button', { name: 'Pull from SAP' }).click()
      await settle(/SAP entities pulled/)
      const said = await problem()
      if (said) throw new Error(`Pull from SAP: ${said}`)
      const line = (await page.getByRole('status').filter({ hasText: 'SAP entities pulled' }).first().innerText()).trim()
      await page.waitForTimeout(1500)
      const read = (await api('/files')).files
      await step('pulled from SAP', { ordersFrom, said: line, files: read.map((f) => [f.name, f.kind, f.state, f.lines]), notStated: read.filter((f) => f.state !== 'stated').map((f) => f.name) }, read)
    } else {
      // Records: every SAP file, dropped as a person drops them.
      await go('/w/records')
      const files = fs.readdirSync(SAP).filter((f) => f.endsWith('.json')).sort().map((f) => path.join(SAP, f))
      await page.locator('[data-testid=drop-input]').setInputFiles(files)
      await page.waitForFunction((n) => document.querySelectorAll('tbody tr').length >= n, files.length, { timeout: LONG })
      await page.waitForTimeout(1500)
      const read = (await api('/files')).files
      await step('SAP files read', { files: read.map((f) => [f.name, f.kind, f.state, f.layout, f.lines]), notStated: read.filter((f) => f.state !== 'stated').map((f) => f.name) }, read)
    }

    // Products: built from SAP's own entities.
    await go('/w/products')
    const t = Date.now()
    await page.getByRole('button', { name: /^From SAP/ }).click()
    await settle(/\d+ products?\b/)
    const said = await problem()
    if (said) throw new Error(`From SAP: ${said}`)
    await page.waitForTimeout(1000)
    const built = (await api('')).products ?? []
    await step('products from SAP', { seconds: (Date.now() - t) / 1000, ...summary(built) }, built)

    // Library: each centre's hour rated from the company's rate card, citing it (the dry run; Stage Z rates live).
    if (RATES) {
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
        await page.getByRole('status').filter({ hasText: `Rate ${Number(r.value)}` }).first().waitFor({ timeout: 120000 }).catch(() => {})
        rated.push({ centre: r.centre, rated: true, value: r.value })
      }
      const unrated = (await api('/library')).items.filter((i) => i.id.startsWith('wc-') && !i.prices.length).map((i) => i.name)
      await step('centres rated', { rated, unrated })
    }
  }

  // The answers: products, the ties against SAP's standard price and centres, jobs, coverage, the Library's bought
  // items, Site, Plan, Forecast, Reports.
  await go('/w/products')
  const after = (await api('')).products ?? []
  await step('products', summary(after), after)
  const ties = await api('/ties')
  const coverage = await api('/coverage')
  await go('/w/records/jobs')
  await step('jobs from released orders', { ties: { items: ties.items?.length ?? null, centres: ties.centres?.length ?? null }, gaps: coverage.gaps?.length ?? null }, { ties, coverage })
  const named = NAMED.length ? after.filter((p) => NAMED.includes(p.name)) : after.slice(0, 1)
  for (const p of named) { await go(`/w/products/${p.id}`); await step(`product ${p.name}`, { cost: p.cost, kg: p.kg, notCounted: p.notCounted }) }
  await go('/w/library')
  const library = await api('/library')
  const wc = (library.items ?? []).filter((i) => String(i.id).startsWith('wc-'))
  const bought = library.bought ?? []
  await step('library', {
    centres: wc.length, centresRated: wc.filter((i) => i.prices?.length).length,
    bought: bought.length, boughtCounted: bought.filter((b) => b.factor).length,
    counted: bought.filter((b) => b.factor).map((b) => [b.name, b.factor.value, b.factor.perUnit, b.factor.rule]),
  }, library)
  for (const [screen, p] of [['site', '/site'], ['plan', '/plan'], ['forecast', null], ['reports', '/reports']]) {
    await go(`/w/${screen}`)
    const said = await problem()
    const answer = p ? await api(p) : undefined
    await step(screen, { problem: said }, answer)
  }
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
