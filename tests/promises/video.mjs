#!/usr/bin/env node
// The CC0015 walkthrough video (her finish list, item 10, 2026-12-11): an empty company built into the base plant by
// clicks (tests/promises/setup/cc0015.mjs), every screen toured as a person sees it (folds closed), then the plant's
// waste recorded and placed by clicks (checks/p4-waste.mjs). Recorded by scripts/demo/recorder.mjs: Chrome's own
// screencast frames, joined by the system ffmpeg, with a caption bar drawn in the page. Every number in a caption is
// read off the screen at that moment; a figure the screen does not show is left out, never filled in.
//
//   node tests/promises/stack.mjs --env .env.tests.local --runner video.mjs -- --out DIR
//
// Writes DIR/cc0015-walkthrough.mp4, captions.srt, captions.vtt and run-log.json.
import fs from 'node:fs'
import path from 'node:path'
import { startRecording } from '../../scripts/demo/recorder.mjs'
import { chromium } from 'playwright'
import { BASE, keepFolded, screenText, settle, words } from './lib/browser.mjs'
import { P1, P2 } from './lib/hand.mjs'
import { buildCC0015 } from './setup/cc0015.mjs'
import { wasteLast } from './checks/p4-waste.mjs'

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d }
const OUT = path.resolve(arg('out', path.join(process.cwd(), 'tests', 'promises', 'out', `video-${new Date().toISOString().replace(/[:.]/g, '-')}`)))
fs.mkdirSync(OUT, { recursive: true })
const runLog = { started: new Date().toISOString(), tree: arg('tree', ''), steps: [], checks: [], error: null }

// Headless Chrome's screencast comes out ~87 px shorter than an emulated viewport (tried 2026-12-11), which hid the
// caption bar; a real 1440 x 987 window with no emulated viewport gives a 1440 x 900 page and full 1440 x 900 frames.
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--window-size=1440,987'] })
const context = await browser.newContext({ viewport: null, acceptDownloads: true })
// Nothing leaves the machine, as in the checks.
await context.route((url) => !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url.href) && !url.href.startsWith('data:') && !url.href.startsWith('blob:'), (route) => route.abort('blockedbyclient'))
const rec = await startRecording(context, OUT, { width: 1440, height: 900, name: 'cc0015-walkthrough.mp4' })
const page = rec.page
const size = await page.evaluate(() => [innerWidth, innerHeight])
if (size[0] !== 1440 || size[1] !== 900) throw new Error(`the page is ${size.join(' x ')}, not 1440 x 900`)

/** A figure read off the screen, or null: the caption leaves it out. */
const read = (text, re, i = 1) => text.match(re)?.[i] ?? null
const join = (...parts) => parts.filter(Boolean).join(' · ')
const screen = async () => words(await screenText(page))

// The build's and the waste journey's own step lines, as the bar's lower line while they run (no pause).
let top = ''
const plain = (s) => String(s).replace(/^records: /, '').replace(/^step: /, '')
const r = {
  log: (s) => { runLog.steps.push(s); rec.say(top, plain(s), 0).catch(() => {}) },
  check: (name, ok, info = {}) => { runLog.checks.push({ name, ok, screen: info.screen ?? null, hand: info.hand ?? null }) },
  shot: async () => {},
  section: () => {},
  waits: () => {},
}
const phase = async (title, lower, dwell = 5000) => { top = title; await rec.say(title, lower, dwell, true) }
async function scrollDown(steps = 3, by = 560, dwell = 1600) {
  for (let i = 0; i < steps; i++) { await page.mouse.wheel(0, by); await page.waitForTimeout(dwell) }
}
async function visit(p, ms = 1500) {
  await rec.clear()
  await page.goto(BASE + p, { timeout: 120000 })
  await settle(page, ms)
}

try {
  const t0 = Date.now()
  await visit('/auth/login', 800)
  await phase("CC0015: one plant's cost and carbon, from its own records",
    'A North Carolina plant (DOE ITAC assessment CC0015), fiscal year 2023. Files marked simulated are made from its record.', 7000)

  // 1. From an empty company, by clicks.
  await phase('From an empty company', 'Sign up, say where the site is, drop the plant\'s files on Records, then answer what they ask.', 4500)
  top = 'Building the plant by clicks'
  const base = await buildCC0015(page, { mode: 'clicks', tag: 'VIDEO', r })
  const built = Math.round((Date.now() - t0) / 1000)
  runLog.steps.push(`built by clicks in ${built} s`)

  // 2. Every screen, as a person sees it: the working stays behind each "Why?".
  keepFolded(page, true)
  await visit('/w')
  let t = await screen()
  await phase('Home: what making cost, and what it emitted', join(
    read(t, /SPENT ON MAKING IN (\d{4}) (\$[\d,.]+)/i, 2) && `spent on making in ${read(t, /SPENT ON MAKING IN (\d{4})/i)}: ${read(t, /SPENT ON MAKING IN \d{4} (\$[\d,.]+)/i)}`,
    read(t, /EMITTED IN \d{4} ([\d,.]+ t CO2e)/i) && `emitted: ${read(t, /EMITTED IN \d{4} ([\d,.]+ t CO2e)/i)}`,
    read(t, /Energy (\$[\d,.]+) ([\d.]+%)/) && `energy: ${read(t, /Energy (\$[\d,.]+) ([\d.]+%)/, 2)} of it`,
  ), 6500)
  await scrollDown(3)

  await visit('/w/site')
  t = await screen()
  await phase('Site: where every dollar went, to the cent', join(
    read(t, /In the products (\$[\d,.]+)/) && `in the products ${read(t, /In the products (\$[\d,.]+)/)}`,
    read(t, /Unused capacity (\$[\d,.]+)/) && `unused capacity ${read(t, /Unused capacity (\$[\d,.]+)/)}`,
    read(t, /Materials (\$[\d,.]+)/) && `materials ${read(t, /Materials (\$[\d,.]+)/)}`,
  ), 6500)
  await scrollDown(2)
  await rec.say('Site: the year\'s carbon, stream by stream', join(
    read(t, /SCOPE 1 AND 2 \(LOCATION\) ([\d,.]+ t CO2e)/i) && `scope 1 and 2: ${read(t, /SCOPE 1 AND 2 \(LOCATION\) ([\d,.]+ t CO2e)/i)}`,
    read(t, /Electricity ([\d,.]+ kg · [\d.]+%)/) && `electricity ${read(t, /Electricity ([\d,.]+ kg · [\d.]+%)/)}`,
    read(t, /Natural gas ([\d,.]+ kg · [\d.]+%)/) && `natural gas ${read(t, /Natural gas ([\d,.]+ kg · [\d.]+%)/)}`,
  ), 5000)
  await scrollDown(2)

  await visit('/w/site/plant', 2500)
  t = await screen()
  await phase('Plant map: the plant as its own files name it', join(
    read(t, /The files name ([^.]+)\./) && `the files name ${read(t, /The files name ([^.]+)\./)}`,
    read(t, /Machining operation ([\d,.]+ kg)/) && `Machining carries ${read(t, /Machining operation ([\d,.]+ kg)/)}`,
  ), 6500)
  await scrollDown(4, 600, 1800)

  await visit('/w/site/carbon')
  t = await screen()
  await phase('Carbon: scopes 1 and 2 at EPA\'s published factors', join(
    read(t, /SCOPE 1 ([\d,.]+) t CO2e/i) && `scope 1: ${read(t, /SCOPE 1 ([\d,.]+) t CO2e/i)} t`,
    read(t, /SCOPE 2, LOCATION-BASED ([\d,.]+) t CO2e/i) && `scope 2, location-based: ${read(t, /SCOPE 2, LOCATION-BASED ([\d,.]+) t CO2e/i)} t`,
    read(t, /SCOPE 2, MARKET-BASED ([\d,.]+) t CO2e/i) && `market-based: ${read(t, /SCOPE 2, MARKET-BASED ([\d,.]+) t CO2e/i)} t`,
  ), 6500)
  await scrollDown(2)

  await visit('/w/products')
  t = await screen()
  const row = (name) => t.match(new RegExp(`${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} piece (\\$[\\d,.]+)(?: [^$]*?)? ([\\d.]+)(?= )`))
  const p1 = row(P1), p2 = row(P2)
  await phase('Products: what each one costs and emits', join(
    p1 && `${P1}: ${p1[1]} and ${p1[2]} kg CO2e a piece`,
    p2 && `${P2}: ${p2[1]} and ${p2[2]} kg CO2e a piece`,
  ), 6500)

  await visit(`/w/products/${base.id[P1]}`)
  for (const [tab, said] of [
    ['Recipe', 'Recipe: the parts the plant\'s own sheet names, at its quantities'],
    ['Inventory', 'Inventory: every input, and the file row it came from'],
    ['Results', 'Results: where the cost and the carbon sit'],
    ['History', 'History: each save, with its figures'],
  ]) {
    await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).click()
    await settle(page, 1200)
    await rec.say(said, '', 4500)
    await scrollDown(1, 500, 1500)
    await page.mouse.wheel(0, -2000)
  }

  await visit('/w/plan')
  const put = page.getByRole('button', { name: 'Put them in the plan' })
  if (await put.count()) {
    await phase('Plan: the plant\'s own recommended cuts', 'The ITAC assessment\'s recommendations, put in the plan by one button.', 4500)
    await put.click()
    await page.getByText(/cuts from .* are in the plan/).first().waitFor({ timeout: 60000 })
    runLog.steps.push('plan: the recommended cuts put in by "Put them in the plan"')
    await settle(page, 1500)
  }
  t = await screen()
  await phase('Plan: what to change, and what it costs and saves', join(
    read(t, /([\d,.]+ t CO2e a year in \d+ open cuts)/),
    read(t, /(Within \$[\d,]+: [^.]*?avoiding [\d,.]+ t a year)/),
  ), 7000)
  await scrollDown(2)

  await visit('/w/forecast')
  t = await screen()
  await phase('Forecast: what the coming years cost and emit', join(
    read(t, /ENERGY IN (\d{4}) (\$[\d,.]+)/i, 2) && `energy in ${read(t, /ENERGY IN (\d{4})/i)}: ${read(t, /ENERGY IN \d{4} (\$[\d,.]+)/i)}`,
    read(t, /(by \d{4} between \$[\d,]+ and \$[\d,]+ \(\d{4} dollars\))/),
  ), 6500)
  await scrollDown(2)

  await visit('/w/reports')
  t = await screen()
  await phase('Reports: what can go to a customer', join(
    read(t, /(\d+ of \d+ ready)/),
    read(t, /Scope 1 and 2 ([\d,.]+ t CO2e)/) && `scope 1 and 2: ${read(t, /Scope 1 and 2 ([\d,.]+ t CO2e)/)}`,
    read(t, /Intensity: ([\d,.]+ kg CO2e per [a-z ]+)\./) && `${read(t, /Intensity: ([\d,.]+ kg CO2e per [a-z ]+)\./)}`,
  ), 6500)
  await scrollDown(2)

  await visit('/w/library')
  await phase('Library: each item, its price and its factor, and where each comes from', '', 5500)
  await scrollDown(2)

  await visit('/w/records')
  t = await screen()
  await phase('Records: every file, what it was read as, and what uses it', join(read(t, /(\d+ files?)[;,]/), read(t, /(none waiting|\d+ needs? you)/)), 5500)

  // 3. The plant's waste, by clicks: the hauler's manifests and invoices, placed at the step that makes it.
  keepFolded(page, false)
  await phase('Waste: the hauler\'s manifests and invoices', 'Recorded by their buttons, then placed on the Plant map at the step that makes it.', 5000)
  top = 'Waste, by clicks'
  await wasteLast({ page, r, base })
  const moved = runLog.checks.find((c) => /its carbon moves by the waste row/.test(c.name))
  const cost = runLog.checks.find((c) => /its cost does not move with the waste/.test(c.name))
  keepFolded(page, true)
  await visit(`/w/products/${base.id[P1]}`)
  await phase(`${P1}, after the waste is placed`, join(
    moved?.screen && `kg CO2e a piece: ${moved.screen}`,
    cost?.screen && `cost a piece unchanged: $${cost.screen}`,
  ), 7000)

  const minutes = Math.round((Date.now() - t0) / 60000)
  const passed = runLog.checks.filter((c) => c.ok).length
  await phase('End', join(`built from an empty company by clicks in ${Math.round(built / 60)} minutes`, `${passed} of ${runLog.checks.length} waste checks matched the hand work`, `${minutes} minutes in all, recorded as it ran`), 7000)
} catch (e) {
  runLog.error = String(e?.stack ?? e).slice(0, 2000)
  await rec.say('The run stopped here', String(e?.message ?? e).slice(0, 160), 3000).catch(() => {})
} finally {
  await rec.stop(runLog)
  fs.writeFileSync(path.join(OUT, 'run-log.json'), JSON.stringify(runLog, null, 2))
  await browser.close()
  console.log(`\nvideo: ${path.join(OUT, 'cc0015-walkthrough.mp4')}${runLog.error ? `\nstopped: ${runLog.error.split('\n')[0]}` : ''}`)
  process.exit(runLog.error ? 1 : 0)
}
