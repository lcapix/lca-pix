#!/usr/bin/env node
/**
 * Stage Z on SAP, recorded from scratch (plan 08): an empty company signs up, pulls its SAP system, builds its
 * products, rates the centres and counts the parts its chosen products use, posts a utility bill, and reads Site,
 * Plan, Forecast and Reports, all on the real screens and in one browser session, driven the way a person uses them
 * (clicks and typing; the app's code is not touched). The video's captions carry the numbers read from the app at that
 * moment, each against the answer set below, written before the run. Long waits are shortened in the video and the
 * caption after each says how long it took (scripts/demo/recorder.mjs).
 *
 *   node scripts/demo/stage-z-sap-recorded.mjs --base http://localhost:3281 --out DIR --env .env.<name>.local
 *     --signup "Company"                       the company, made through the real sign-up (a test sign-in is written
 *                                              to the --env file, never printed)
 *     --product "Bike R10" ...                 the products gone deep on (shown before and after)
 *     --rate "Assembly (R10) time=51-2090" ...  a centre's hour at the BLS wage for the SOC (Library > Public prices)
 *     --spend "Frame-R10=336991" ...           a bought item counted by spend at EPA's factor for the NAICS code
 *     --bill <file> --meter electricity:kWh --vendor "Name" --open-year 2025 --open-year 2024
 *     --grid-region US --run-emissions 2024-01-01:2024-12-31
 *     --hand "Bike R10=1.9448/0.222" ...       the answer set: cost and kg CO2e a product should come to
 *     --hand-site 122.0 --hand-forecast 68.27/122.017 --hand-standard "Bike R10=18.65"
 * Writes DIR/stage-z.mp4, captions.vtt, captions.srt, run-log.json and stills/.
 */
import { chromium } from 'playwright'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { startRecording } from './recorder.mjs'
import { confirmIfAsked } from '../uat/confirm.mjs'

const all = (k) => process.argv.flatMap((a, i) => (a === `--${k}` ? [process.argv[i + 1]] : []))
const arg = (k, d) => all(k)[0] ?? d
const pair = (s) => { const i = s.lastIndexOf('='); return [s.slice(0, i).trim(), s.slice(i + 1).trim()] }
const BASE = arg('base', 'http://localhost:3281')
const OUT = path.resolve(arg('out', 'stage-z-sap-recorded-out'))
const ENV_FILE = path.resolve(arg('env', '.env.stage-z-recorded.local'))
const SIGNUP = arg('signup')
const PRODUCTS = all('product')
const RATES = all('rate').map(pair), SPEND = all('spend').map(pair)
const BILL = arg('bill') ? path.resolve(arg('bill')) : null
const [SERVICE, UNIT] = arg('meter', 'electricity:kWh').split(':')
const VENDOR = arg('vendor'), OPEN_YEARS = all('open-year')
const GRID = arg('grid-region'), RUN = arg('run-emissions')
const HAND = Object.fromEntries(all('hand').map(pair).map(([k, v]) => [k, v.split('/')]))
const HAND_SITE = arg('hand-site'), HAND_FORECAST = arg('hand-forecast')?.split('/')
const HAND_STANDARD = Object.fromEntries(all('hand-standard').map(pair))
const LONG = 60 * 60 * 1000

if (!/\.env[^/]*\.local$/.test(path.basename(ENV_FILE))) throw new Error('--env must be a gitignored .env*.local file')
const readEnv = () => (fs.existsSync(ENV_FILE) ? Object.fromEntries(fs.readFileSync(ENV_FILE, 'utf8').split('\n').filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2))) : {})
let env = readEnv()
if (env.STAGE_Z_SAP_EMAIL) throw new Error(`${path.basename(ENV_FILE)} has a sign-in already: a recorded run starts from an empty company (give a new --env file)`)
if (!SIGNUP) throw new Error('--signup "<company>" names the empty company')
fs.writeFileSync(ENV_FILE, `STAGE_Z_SAP_EMAIL=stage-z-sap-${crypto.randomBytes(4).toString('hex')}@lcapix.test\nSTAGE_Z_SAP_PASSWORD=${crypto.randomBytes(15).toString('base64url')}\n`, { mode: 0o600 })
env = readEnv()

fs.mkdirSync(path.join(OUT, 'stills'), { recursive: true })
const log = { started: new Date().toISOString(), base: BASE, picks: { products: PRODUCTS, rates: RATES, spend: SPEND, bill: BILL && path.basename(BILL), meter: `${SERVICE} ${UNIT}`, vendor: VENDOR, openYears: OPEN_YEARS, grid: GRID, run: RUN }, hand: { products: HAND, site: HAND_SITE, forecast: HAND_FORECAST, standard: HAND_STANDARD }, steps: [], checks: [], error: null }
const t0 = Date.now()
const browser = await chromium.launch({ channel: 'chrome', headless: false, args: ['--window-size=1440,1000'] })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const rec = await startRecording(context, OUT)
const page = rec.page
const say = rec.say
let still = 0
const step = async (name, data = {}) => {
  const file = `${String(++still).padStart(2, '0')}-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase().slice(0, 60)}.png`
  await page.screenshot({ path: path.join(OUT, 'stills', file) }).catch(() => {})
  log.steps.push({ t: (Date.now() - t0) / 1000, name, still: file, ...data })
  console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${name} ${JSON.stringify(data).slice(0, 240)}`)
}
/** A number from the app against the answer set: logged, and said in the caption as it is. */
const check = (what, app, hand, dp) => {
  const same = hand == null ? null : Number(Number(app).toFixed(dp)) === Number(Number(hand).toFixed(dp))
  log.checks.push({ what, app: String(app), hand: hand ?? null, same })
  return hand == null ? '' : same ? `Worked by hand before the run: ${hand}. Same.` : `Worked by hand before the run: ${hand}. DIFFERENT.`
}
const api = (p) => page.evaluate(async (p) => { const r = await fetch(p.startsWith('/api/') ? p : '/api/w' + p, { headers: { Authorization: 'Bearer ' + localStorage.getItem('auth_token') } }); return r.json() }, p)
const go = async (p) => { await rec.clear(); await page.goto(BASE + p, { timeout: LONG }); await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {}); await page.waitForTimeout(800) }
const ALERT = '.ds-callout[role=alert]'
const settle = (done) => page.waitForFunction(([src, sel]) => new RegExp(src).test(document.body.innerText) || !!document.querySelector(sel), [done.source, ALERT], { timeout: LONG })
const problem = async () => ((await page.locator(ALERT).count()) ? (await page.locator(ALERT).first().innerText()).trim() : null)
const dur = (s) => (s < 90 ? `${s.toFixed(0)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`)
const money = (x, dp = 2) => `$${Number(x).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })}`
const n = (x) => Number(x).toLocaleString('en-US')

try {
  // ── An empty company ──
  await page.goto(BASE + '/auth/signup')
  await say('LCAPIX on SAP: a company connects the SAP system it already runs, and gets cost and carbon for its products.', "Recorded from scratch on SAP's own S/4HANA Cloud sandbox (api.sap.com), SAP's demo company: records no test was built on.", 8000, true)
  await say('A new company signs up. Nothing is set up and nothing is typed in but its name.', '')
  await page.getByLabel('Your name').fill('Stage Z')
  await page.getByLabel('Email').fill(env.STAGE_Z_SAP_EMAIL)
  await page.getByLabel('Password', { exact: true }).fill(env.STAGE_Z_SAP_PASSWORD)
  const asked = Date.now() - 1000
  await page.getByRole('button', { name: 'Create account' }).click()
  // R6.5: the account opens from its emailed link (the local outbox), with its password.
  await confirmIfAsked(page, env.STAGE_Z_SAP_EMAIL, env.STAGE_Z_SAP_PASSWORD, { asked })
  const fullName = page.getByLabel('Full name')
  if (!(await fullName.inputValue())) await fullName.fill('Stage Z')
  await page.getByLabel(/^Company/).fill(SIGNUP)
  await page.getByRole('button', { name: /^Continue/ }).click()
  await page.waitForURL(/\/(home|w\/)/, { timeout: 60000 })
  await go('/w/products')
  const empty = await api('')
  await step('empty company', { products: empty.products?.length, files: empty.files?.length })
  await say(`${SIGNUP} is empty: ${empty.products?.length ?? 0} products, ${empty.files?.length ?? 0} records.`, 'The Library starts with a few cited prices and factors, nothing else.')

  // ── Records: Pull from SAP ──
  await go('/w/records')
  const from = await page.getByLabel('SAP orders planned from').inputValue()
  await say('Records: "Pull from SAP" reads its APIs, read-only, with the connection the company set up.', `Products, prices, costing lot sizes, BOMs, routings, work centres, and the orders planned from ${from}.`)
  await page.getByRole('button', { name: 'Pull from SAP' }).click()
  const pull = await rec.wait(() => settle(/SAP entities pulled/))
  const pulledSaid = await problem()
  if (pulledSaid) throw new Error(`Pull from SAP: ${pulledSaid}`)
  const line = (await page.getByRole('status').filter({ hasText: 'SAP entities pulled' }).first().innerText()).trim()
  await page.waitForTimeout(1500)
  const files = (await api('/files')).files
  const stated = files.filter((f) => f.state === 'stated').length
  const records = files.reduce((s, f) => s + Number(f.lines ?? 0), 0)
  await step('pulled from SAP', { seconds: pull.seconds, said: line, files: files.map((f) => [f.name, f.state, f.lines]) })
  await say(`${files.length} of SAP's entities, ${n(records)} records, in ${dur(pull.seconds)} (shortened in the video).`, `${stated} of ${files.length} stated with nothing asked: SAP's own service names each record's type. ${line.includes('no value') ? 'SAP sent some fields with no value; they are read as no value, and counted on the screen.' : ''}`, 8000)

  // ── Products from SAP ──
  await go('/w/products')
  await say('Products: "From SAP" builds every finished product from its BOM and routing, with nothing to map.', 'One BOM per product by SAP\'s own fields (production first, the plant whose routing makes it); the others are named.')
  await page.getByRole('button', { name: /^From SAP/ }).click()
  const build = await rec.wait(() => settle(/\d+ products?\b/))
  const builtSaid = await problem()
  if (builtSaid) throw new Error(`From SAP: ${builtSaid}`)
  await page.waitForTimeout(1500)
  const built = (await api('')).products ?? []
  await step('products from SAP', { seconds: build.seconds, products: built.length, costed: built.filter((p) => Number(p.cost) > 0).length })
  await say(`${n(built.length)} products in ${dur(build.seconds)} (shortened in the video); ${n(built.filter((p) => Number(p.cost) > 0).length)} with a cost from SAP's standard prices.`, 'Carbon is not counted yet: SAP holds no footprints, and no rates for its work centres.', 7500)

  const byName = (name) => built.find((p) => p.name === name)
  for (const name of PRODUCTS.slice(0, 1)) {
    const p = byName(name)
    if (!p) throw new Error(`no product named ${name}`)
    await go(`/w/products/${p.id}`)
    const d = await api(`/products/${p.id}`)
    const inputs = Object.values(d.model.recipes).flatMap((r) => r.operations.flatMap((o) => o.inputs))
    const setup = inputs.find((i) => /setup \(standard value 1/.test(i.source?.label ?? ''))
    await step(`${name} from SAP`, { cost: d.answer.saved.cost, notCounted: d.notCounted.length, setup: setup?.source?.label ?? null })
    await say(`${name}: ${money(d.answer.saved.cost, 4)} a bike so far, its parts at SAP's standard prices at the plant whose BOM makes it.`, `${d.notCounted.length} things not counted yet, each named: the centres' time has no rate, and the parts no footprint.`, 7000)
    if (setup) await say('Setup is once per production lot, as SAP books it.', setup.source.label.replace(/^.*?: /, ''), 7000)
  }

  // ── Library: the centres rated ──
  await say('No SAP API carries what an hour at a work centre costs: that is SAP\'s cost accounting.', 'So the company rates each centre its products use. Here: the BLS national mean wage for the occupation, cited.', 7000, true)
  const saves = []
  for (const [item, soc] of RATES) {
    await go('/w/library/public-prices')
    const form = page.locator('form', { hasText: 'Wages (US BLS' })
    await form.getByLabel('SOC code').fill(soc)
    await form.getByRole('button', { name: 'Look up' }).click()
    await form.getByText(/\$\/hr/).first().waitFor({ timeout: 60000 })
    const answer = (await form.locator('strong').nth(1).innerText().catch(() => '')).trim()
    await form.locator('select').last().selectOption({ label: item })
    const t = Date.now()
    await form.getByRole('button', { name: 'Save as its rate' }).click()
    await form.getByText(/took it in a new version/).first().waitFor({ timeout: 120000 })
    saves.push((Date.now() - t) / 1000)
    await step(`rate ${item}`, { soc, answer, seconds: saves.at(-1) })
    await say(`${item}: ${answer} (BLS SOC ${soc}).`, `Saved in ${saves.at(-1).toFixed(1)} s; every product using the centre takes it in a new version.`, 3500)
  }

  // ── Library: the parts counted by spend ──
  await go('/w/library')
  await say('SAP\'s parts carry no footprint. With no supplier\'s figure, a part is counted by its spend, as a proxy, labelled as one.', 'Its SAP standard price times EPA\'s Supply Chain GHG Emission Factor for the industry named (v1.3, per 2022 USD).', 7000)
  for (const [item, naics] of SPEND) {
    await go('/w/library')
    const form = page.locator('form', { hasText: 'Count an item by its spend' })
    await form.locator('select').selectOption({ label: item })
    await form.getByPlaceholder('NAICS (6 digits)').fill(naics)
    const t = Date.now()
    await form.getByRole('button', { name: 'Count it by spend' }).click()
    await page.getByText(/Spend-based factor/).first().waitFor({ timeout: 120000 })
    saves.push((Date.now() - t) / 1000)
    const said = (await page.getByText(/Spend-based factor/).first().innerText()).trim()
    await step(`spend ${item}`, { naics, said, seconds: saves.at(-1) })
    await say(`${item}: NAICS ${naics}.`, said.replace(/; new versions of.*$/, '').slice(0, 200), 1500)
  }
  log.saves = { count: saves.length, mean: saves.reduce((s, x) => s + x, 0) / saves.length, max: Math.max(...saves) }
  await say(`${saves.length} Library saves, ${log.saves.mean.toFixed(1)} s each on average (the longest ${log.saves.max.toFixed(1)} s).`, '', 4500)

  // ── The products, after ──
  const after = (await api('')).products ?? []
  for (const name of PRODUCTS) {
    const p = after.find((x) => x.name === name)
    await go(`/w/products/${p.id}`)
    const d = await api(`/products/${p.id}`)
    const [hc, hk] = HAND[name] ?? []
    const c1 = check(`${name} cost`, d.answer.saved.cost, hc, 4), c2 = check(`${name} kg`, d.answer.saved.kg, hk, 5)
    await step(`${name} after`, { cost: d.answer.saved.cost, kg: d.answer.saved.kg, notCounted: d.notCounted.length })
    await say(`${name}: ${money(d.answer.saved.cost, 4)} and ${Number(d.answer.saved.kg).toFixed(5)} kg CO2e a bike; ${d.notCounted.length} not counted.`, `${c1} ${c2}`.trim(), 8000)
  }

  // ── Ties: the model against SAP's standard price ──
  await go('/w/records')
  const ties = await api('/ties')
  await page.getByText(/standard price/i).first().scrollIntoViewIfNeeded().catch(() => {})
  for (const name of PRODUCTS.slice(0, 1)) {
    const t = (ties.items ?? []).find((i) => i.item === name)
    if (!t) continue
    const c = check(`${name} SAP standard price`, t.recorded, HAND_STANDARD[name], 2)
    await step(`ties ${name}`, t)
    await say(`Ties: ${name} in the model ${money(t.model, 2)}, SAP's standard price ${money(t.recorded, 2)}.`, `${c} The ${money(t.notExplained, 2)} not explained is SAP's activity prices and overhead, which these APIs do not carry; it is shown, not hidden.`, 9000)
  }

  if (BILL) {
    // ── The bill ──
    await go('/w/records')
    await say('Site, Plan and Forecast need the bills: SAP does not hold them. The company drops its utility bill.', `${path.basename(BILL)}: Green Button, the US standard for utility data.`, 6000)
    await page.locator('[data-testid=drop-input]').setInputFiles([BILL])
    await page.getByText(path.basename(BILL)).first().waitFor({ timeout: 120000 })
    await page.waitForTimeout(1500)
    await step('bill dropped', { problem: await problem() })

    await go('/w/records/utilities')
    await say('Its meter, on Records > Utilities.', `${SERVICE}, read in ${UNIT}.`, 3000)
    const add = page.locator('form', { hasText: 'Add a meter' })
    const facility = add.getByLabel('Facility')
    const first = (await facility.locator('option').evaluateAll((os) => os.map((o) => [o.value, o.textContent]))).find(([v]) => v)
    await facility.selectOption(first[0])
    await add.getByLabel('Service').selectOption(SERVICE)
    await add.getByLabel('Unit the bill reads in').fill(UNIT)
    await add.getByRole('button', { name: 'Add the meter' }).click()
    await page.getByText('Meter added.').first().waitFor({ timeout: 60000 })
    await step('meter added')

    if (VENDOR) {
      await go('/w/records/bills')
      await say('The bill names no utility, so the company adds it as a vendor.', VENDOR, 3000)
      const form = page.locator('form', { hasText: 'Add a vendor' })
      await form.getByLabel('Name', { exact: true }).fill(VENDOR)
      await form.getByRole('button', { name: 'Add the vendor' }).click()
      await page.getByText(`${VENDOR} added.`).first().waitFor({ timeout: 60000 })
      await step('vendor added')
    }
    for (const year of OPEN_YEARS) {
      await go('/w/records/history')
      if (year === OPEN_YEARS[0]) await say('The bill is from an earlier year than the books, so its years are opened first.', 'Records > Months and history.', 3500)
      await page.getByRole('button', { name: `Open ${year}, for older records` }).click()
      await page.getByRole('button', { name: `Open ${Number(year) - 1}, for older records` }).waitFor({ timeout: 60000 })
      await step(`year ${year} opened`)
    }

    await go('/w/records/documents')
    const inbox = await api('/api/books/documents')
    const listed = (inbox.documents ?? inbox.data ?? inbox).length ?? null
    await say(`The books' Documents hold ${listed === 1 ? 'the bill alone' : `${listed} documents`}: SAP's ${files.length} files are Records' readings, not the books' to post.`, '', 5000)
    await page.getByRole('button', { name: `Review ${path.basename(BILL)}` }).click()
    await page.getByLabel('Meter', { exact: true }).waitFor({ timeout: 60000 })
    const why = (await page.locator('[id^=approve-why-]').first().innerText().catch(() => '')).trim()
    await say('Nothing is posted until it is approved. Until the bill has its vendor and meter, Approve says what is missing.', why.slice(0, 200), 6000)
    if (VENDOR) await page.getByLabel('Vendor', { exact: true }).selectOption({ label: VENDOR })
    const meter = page.getByLabel('Meter', { exact: true })
    await meter.selectOption((await meter.locator('option').evaluateAll((os) => os.map((o) => o.value).filter(Boolean)))[0])
    const save = page.getByRole('button', { name: 'Save', exact: true })
    if (await save.isEnabled()) { await save.click(); await page.waitForFunction(() => /Posts it to the books|A check holds it back/.test(document.body.innerText), null, { timeout: 60000 }) }
    await page.getByRole('button', { name: 'Approve and post' }).click()
    await page.waitForFunction(() => /Approved: utility bill[^\n]*posted/.test(document.body.innerText) || !!document.querySelector('.ds-callout[role=alert]'), null, { timeout: 120000 })
    const posted = page.getByText(/Approved: utility bill[^\n]*posted/)
    if (!(await posted.count())) throw new Error(`Approve and post did not post: ${await problem()}`)
    const postedSaid = (await posted.first().innerText()).trim()
    await step('bill approved', { said: postedSaid })
    await say('Saved, approved and posted to the books.', postedSaid.slice(0, 200), 5000)
  }

  if (GRID || RUN) {
    await go('/w/site/carbon')
    await say(`The site's grid region: ${GRID}. SAP's records do not say where the plant is, so the US average is used, and labelled.`, 'Site > Carbon, eGRID 2023.', 5000)
    if (GRID) {
      const region = page.getByLabel('eGRID subregion').first()
      await region.selectOption(GRID)
      const form = page.locator('div').filter({ has: region }).filter({ has: page.getByRole('button', { name: 'Save', exact: true }) }).last()
      await form.getByRole('button', { name: 'Save', exact: true }).click()
      await page.getByText(new RegExp(`eGRID ${GRID}\\b`)).first().waitFor({ timeout: 60000 })
      await step(`grid region ${GRID}`)
    }
    if (RUN) {
      const [a, b] = RUN.split(':')
      await page.getByLabel('From', { exact: true }).fill(a)
      await page.getByLabel('To', { exact: true }).fill(b)
      await page.getByRole('button', { name: 'Run the emissions' }).click()
      await page.waitForFunction(() => /posted|Nothing to post|ran/i.test([...document.querySelectorAll('[role=status], .ds-saved')].map((e) => e.textContent).join(' ')) || !!document.querySelector('.ds-callout[role=alert]'), null, { timeout: 120000 }).catch(() => {})
      await page.waitForTimeout(1500)
      await step(`emissions ${a} to ${b}`, { said: (await page.locator('[role=status], .ds-saved').allInnerTexts()).join(' | ').slice(0, 300) })
    }
  }

  // ── Site, Plan, Forecast, Reports ──
  await go('/w/site')
  const site = await api('/site')
  const s2 = site.emissions?.scope2LocationKg
  await step('site', { cost: site.cost?.energy, scope2: s2, problem: await problem() })
  await say(`Site: ${money(site.cost?.energy ?? 0)} of energy, ${s2} kg CO2e of scope 2 (location-based).`, `${check('site scope 2 kg', s2, HAND_SITE, 1)} ${site.emissions?.trace?.scope2Location ?? ''}`.slice(0, 260), 8000)

  await go('/w/plan')
  const plan = await api('/plan')
  await step('plan', { empty: plan.empty ?? null, options: plan.options?.length ?? 0 })
  await say(plan.empty ? 'Plan: no change is weighed yet.' : `Plan: ${plan.options.length} changes weighed.`, plan.empty ?? '', 7000)

  await go('/w/forecast')
  const fc = await api('/forecast')
  const y = fc.nextTwelveMonths?.year
  await step('forecast', { year: y })
  await say(`Forecast, the next 12 months: ${money(y?.cost ?? 0)} and ${y?.kg_co2e} kg CO2e, from the one bill.`, `${check('forecast cost', y?.cost, HAND_FORECAST?.[0], 2)} ${check('forecast kg', y?.kg_co2e, HAND_FORECAST?.[1], 3)} A projection, labelled as one.`.trim(), 7000)

  await go('/w/reports')
  const reports = (await api('/reports')).reports ?? []
  await step('reports', { reports: reports.length, ready: reports.filter((r) => r.ready).length })
  await say(`Reports: ${n(reports.filter((r) => r.ready).length)} of ${n(reports.length)} ready to export (HTML, PDF, PowerPoint, CSV, JSON).`, 'A product that cannot be computed is listed with why, never left out.', 6000)

  const differs = log.checks.filter((c) => c.same === false)
  await say('From an empty company to its SAP products with cost and carbon, each number traced to SAP, BLS, EPA or the bill.', differs.length ? `${differs.length} numbers differ from the hand-worked answers: ${differs.map((c) => c.what).join(', ')}.` : `${log.checks.filter((c) => c.same).length} numbers checked against answers worked by hand before the run: all the same.`, 9000, true)
  await step('done')
} catch (e) {
  log.error = String(e?.stack ?? e)
  console.error(e)
  await step('failed', { problem: await problem().catch(() => null) }).catch(() => {})
  await say('The run stopped here.', String(e?.message ?? e).slice(0, 200), 4000).catch(() => {})
} finally {
  await rec.stop(log)
  await context.close()
  await browser.close()
  log.finished = new Date().toISOString()
  fs.writeFileSync(path.join(OUT, 'run-log.json'), JSON.stringify(log, null, 1))
  console.log('wrote', OUT)
}
process.exit(log.error ? 1 : 0)
