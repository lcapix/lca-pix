#!/usr/bin/env node
// The CC0015 walkthrough video (her finish list, item 10, 2026-12-11): an empty company built into the base plant by
// clicks (tests/promises/setup/cc0015.mjs), every screen toured as a person sees it (folds closed), then the plant's
// waste recorded and placed by clicks (checks/p4-waste.mjs). Recorded by scripts/demo/recorder.mjs: Chrome's own
// screencast frames, joined by the system ffmpeg, the captions in a band under the page and each scene spoken by the
// Mac's Samantha voice (her ask, 2026-12-11). Every number in a caption is read off the screen at that moment; the
// spoken line rounds the same number ("about 26.1 million dollars"); a figure the screen does not show is left out.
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
const rec = await startRecording(context, OUT, { width: 1440, height: 900, name: 'cc0015-walkthrough.mp4', band: true, voice: 'Samantha' })
const page = rec.page
const size = await page.evaluate(() => [innerWidth, innerHeight])
if (size[0] !== 1440 || size[1] !== 900) throw new Error(`the page is ${size.join(' x ')}, not 1440 x 900`)

/** A figure read off the screen, or null: the caption leaves it out. */
const read = (text, re, i = 1) => text.match(re)?.[i] ?? null
const join = (...parts) => parts.filter(Boolean).join(' · ')
const sentence = (...parts) => parts.filter(Boolean).join(' ')
// The spoken numbers: the screen's own figure, rounded the way a person says it.
const num = (s) => (s == null ? null : Number(String(s).replace(/[$,]/g, '').split(' ')[0]))
const dollars = (s) => {
  const n = num(s)
  if (n == null || !Number.isFinite(n)) return null
  return n >= 1e6 ? `about ${(n / 1e6).toFixed(1)} million dollars` : n >= 1e3 ? `about ${Math.round(n / 1e3)} thousand dollars` : `about ${Math.round(n)} dollars`
}
const tonnes = (s) => { const n = num(s); return n == null || !Number.isFinite(n) ? null : `about ${Math.round(n).toLocaleString('en-US')} tonnes` }
const kilos = (s) => { const n = num(s); return n == null || !Number.isFinite(n) ? null : `about ${n.toFixed(1)} kilograms` }
/** The Plant map overview's boxes, by their spoken labels ("Machining: $3,706,285"). */
const flowBoxes = async () => Object.fromEntries((await page.getByTestId('site-flow-box').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''))).map((l) => [l.split(': ')[0], l.split(': ').slice(1).join(': ')]))
const screen = async () => words(await screenText(page))

// The build's and the waste journey's own step lines, as the bar's lower line while they run (no pause).
let top = ''
const plain = (s) => String(s).replace(/^records: /, '').replace(/^step: /, '')
const r = {
  log: (s) => { runLog.steps.push(s); rec.say(top, plain(s), 0, false, null).catch(() => {}) },
  check: (name, ok, info = {}) => { runLog.checks.push({ name, ok, screen: info.screen ?? null, hand: info.hand ?? null }) },
  shot: async () => {},
  section: () => {},
  waits: () => {},
}
const phase = async (title, lower, dwell = 5000, spoken) => { top = title; await rec.say(title, lower, dwell, true, spoken) }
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
    'A North Carolina plant (DOE ITAC assessment CC0015), fiscal year 2023. Files marked simulated are made from its record.', 7000,
    'This is CC0015, a plant in North Carolina. We work out its cost and carbon for 2023 from its own records.')

  // 1. From an empty company, by clicks.
  await phase('From an empty company', 'Sign up, say where the site is, drop the plant\'s files on Records, then answer what they ask.', 4500,
    'We start from an empty company. We sign up, say where the site is, drop the plant\'s files on Records, and answer what they ask. This part plays three times faster.')
  top = 'Building the plant by clicks (three times faster)'
  const base = await rec.fast(() => buildCC0015(page, { mode: 'clicks', tag: 'VIDEO', r }), 3)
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
  ), 6500, sentence(
    read(t, /SPENT ON MAKING IN \d{4} (\$[\d,.]+)/i) && `In ${read(t, /SPENT ON MAKING IN (\d{4})/i)}, the plant spent ${dollars(read(t, /SPENT ON MAKING IN \d{4} (\$[\d,.]+)/i))} on making.`,
    read(t, /EMITTED IN \d{4} ([\d,.]+) t CO2e/i) && `It emitted ${tonnes(read(t, /EMITTED IN \d{4} ([\d,.]+) t CO2e/i))} of CO2 equivalent.`,
  ) || 'Home shows what making cost, and what it emitted.')
  await scrollDown(3)

  await visit('/w/site')
  t = await screen()
  await phase('Site: where every dollar went, to the cent', join(
    read(t, /In the products (\$[\d,.]+)/) && `in the products ${read(t, /In the products (\$[\d,.]+)/)}`,
    read(t, /Unused capacity (\$[\d,.]+)/) && `unused capacity ${read(t, /Unused capacity (\$[\d,.]+)/)}`,
    read(t, /Materials (\$[\d,.]+)/) && `materials ${read(t, /Materials (\$[\d,.]+)/)}`,
  ), 6500, sentence('The site follows every dollar to where it went.',
    read(t, /In the products (\$[\d,.]+)/) && `${dollars(read(t, /In the products (\$[\d,.]+)/))[0].toUpperCase()}${dollars(read(t, /In the products (\$[\d,.]+)/)).slice(1)} went into the products,`,
    read(t, /Unused capacity (\$[\d,.]+)/) && `and ${dollars(read(t, /Unused capacity (\$[\d,.]+)/))} paid for capacity nobody used.`))
  await scrollDown(2)
  await rec.say('Site: the year\'s carbon, stream by stream', join(
    read(t, /SCOPE 1 AND 2 \(LOCATION\) ([\d,.]+ t CO2e)/i) && `scope 1 and 2: ${read(t, /SCOPE 1 AND 2 \(LOCATION\) ([\d,.]+ t CO2e)/i)}`,
    read(t, /Electricity ([\d,.]+ kg · [\d.]+%)/) && `electricity ${read(t, /Electricity ([\d,.]+ kg · [\d.]+%)/)}`,
    read(t, /Natural gas ([\d,.]+ kg · [\d.]+%)/) && `natural gas ${read(t, /Natural gas ([\d,.]+ kg · [\d.]+%)/)}`,
  ), 5000, false, read(t, /SCOPE 1 AND 2 \(LOCATION\) ([\d,.]+) t CO2e/i)
    ? `Its scope 1 and 2 carbon comes to ${tonnes(read(t, /SCOPE 1 AND 2 \(LOCATION\) ([\d,.]+) t CO2e/i))}, from electricity and natural gas.`
    : 'Below it, the year\'s carbon, stream by stream.')
  await scrollDown(2)

  await visit('/w/site/plant', 2500)
  const flow = page.getByTestId('site-flow')
  await flow.scrollIntoViewIfNeeded().catch(() => {})
  let box = await flowBoxes()
  const centres = Object.keys(box).filter((k) => /Machining|Assembly/.test(k))
  await phase('Plant map: the whole site on one page', join(
    box['People'] && `people ${box['People']}`, box['Machines, buildings and overhead'] && `machines, buildings and overhead ${box['Machines, buildings and overhead']}`,
    ...centres.map((k) => `${k} ${box[k]}`), box["Overheads (the site's rest)"] && `overheads ${box["Overheads (the site's rest)"]}`,
  ), 6500, 'The plant map shows the whole site on one page. On the left, what the books say came in. In the middle, the work centres, the overheads, and the materials. On the right, the products, and the capacity nobody used.')
  const asm = page.locator('[data-testid="site-flow-box"][aria-label^="Assembly and test"]')
  if (await asm.count()) {
    await asm.first().click()
    await settle(page, 800)
    t = await screen()
    const detail = words(await page.getByTestId('site-flow-detail').innerText().catch(() => ''))
    await rec.say('Assembly and test: no energy is measured there', join(box['Assembly and test'] && `its pool ${box['Assembly and test']}`, read(detail, /([\d,]+ of [\d,]+ h used \([\d.]+%\))/)), 5000, false,
      sentence(box['Assembly and test'] && `Assembly and test carries ${dollars(box['Assembly and test'])} a year.`, 'No energy is measured there, so the map says so, and offers to add it, instead of showing zero.'))
    await asm.first().click()
  }
  const carbon = flow.getByRole('radio', { name: 'Carbon' }).or(flow.getByRole('button', { name: 'Carbon' })).first()
  if (await carbon.count()) {
    await carbon.click()
    await settle(page, 900)
    box = await flowBoxes()
    const total = read(await flow.getByTestId('site-flow-said').innerText().catch(() => ''), /^([\d,.]+) t CO2e/)
    const rest = box["Overheads (the site's rest)"]
    const share = total && rest ? Math.round((num(rest) / num(total)) * 100) : null
    await rec.say('Plant map, in carbon: what comes in, and where it sits', join(box['Electricity'] && `electricity ${box['Electricity']}`, box['Natural gas'] && `natural gas ${box['Natural gas']}`, rest && `overheads ${rest}`), 5500, false,
      sentence(box['Electricity'] && box['Natural gas'] && `In carbon, ${tonnes(box['Electricity'])} come in with the electricity and ${tonnes(box['Natural gas'])} with the gas.`,
        share != null && `${share} percent sits in the overheads, because no work centre measures it yet.`))
  }
  // Under the overview, the tier map: the same site place by place, on the same switch; a line folded and unfolded.
  const tiers = page.getByTestId('plant-map')
  if (await tiers.count()) {
    await tiers.evaluate((e) => e.scrollIntoView({ behavior: 'smooth', block: 'center' }))
    await settle(page, 1200)
    const siteText = await tiers.getByTestId('plant-site').first().innerText().catch(() => '')
    const siteName = siteText.split('\n')[0].trim()
    const siteKg = read(words(siteText), /([\d,.]+) kg/)
    const shown = await tiers.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { checked: true }).innerText().catch(() => '')
    await rec.say('Tier map: the same site, place by place', join(siteName && siteKg && `${siteName} ${siteKg} kg CO2e`, shown && `showing ${shown.trim().toLowerCase()}, from the one switch`), 5000, false,
      sentence('Below it is the tier map: the same site, place by place.', 'One switch drives both views, so it shows carbon too.',
        siteKg && `The site's energy comes to ${tonnes(String(num(siteKg) / 1000))}.`))
    const folds = await tiers.locator('button.pm-fold').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''))
    const lineName = folds.find((l) => l.startsWith('Fold ') && l !== `Fold ${siteName}`)?.slice(5)
    if (lineName) {
      await tiers.getByRole('button', { name: `Fold ${lineName}`, exact: true }).click()
      await settle(page, 900)
      const count = (await tiers.getByRole('button', { name: `Unfold ${lineName}`, exact: true }).innerText().catch(() => '')).trim()
      const n = Number(count.replace('+', ''))
      await rec.say(`${lineName}, folded`, join(count && `${count} under it`), 4500, false,
        `Fold ${lineName}, and the ${Number.isFinite(n) && n > 0 ? `${n} ` : ''}places under it close into one box. Unfold it, and they come back.`)
      await tiers.getByRole('button', { name: `Unfold ${lineName}`, exact: true }).click()
      await settle(page, 1200)
    }
  }
  // A silent caption for the scroll, so the fold's caption does not sit over the places and pools.
  await rec.say('Under the map: the places, the bills check and the pools', '', 0, false, null)
  await scrollDown(3, 600, 1800)

  await visit('/w/site/carbon')
  t = await screen()
  await phase('Carbon: scopes 1 and 2 at EPA\'s published factors', join(
    read(t, /SCOPE 1 ([\d,.]+) t CO2e/i) && `scope 1: ${read(t, /SCOPE 1 ([\d,.]+) t CO2e/i)} t`,
    read(t, /SCOPE 2, LOCATION-BASED ([\d,.]+) t CO2e/i) && `scope 2, location-based: ${read(t, /SCOPE 2, LOCATION-BASED ([\d,.]+) t CO2e/i)} t`,
    read(t, /SCOPE 2, MARKET-BASED ([\d,.]+) t CO2e/i) && `market-based: ${read(t, /SCOPE 2, MARKET-BASED ([\d,.]+) t CO2e/i)} t`,
  ), 6500, read(t, /SCOPE 1 ([\d,.]+) t CO2e/i) && read(t, /SCOPE 2, LOCATION-BASED ([\d,.]+) t CO2e/i)
    ? `At EPA's published factors, scope 1 is ${tonnes(read(t, /SCOPE 1 ([\d,.]+) t CO2e/i))}, and scope 2 is ${tonnes(read(t, /SCOPE 2, LOCATION-BASED ([\d,.]+) t CO2e/i))}.`
    : 'The carbon page counts scopes 1 and 2 at EPA\'s published factors.')
  await scrollDown(2)

  await visit('/w/products')
  t = await screen()
  const row = (name) => t.match(new RegExp(`${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} piece (\\$[\\d,.]+)(?: [^$]*?)? ([\\d.]+)(?= )`))
  const p1 = row(P1), p2 = row(P2)
  await phase('Products: what each one costs and emits', join(
    p1 && `${P1}: ${p1[1]} and ${p1[2]} kg CO2e a piece`,
    p2 && `${P2}: ${p2[1]} and ${p2[2]} kg CO2e a piece`,
  ), 6500, p1 ? `Each product gets its own figure. ${P1} costs ${dollars(p1[1])} and emits ${kilos(p1[2])} a piece.` : 'Each product gets its own cost and carbon a piece.')

  await visit(`/w/products/${base.id[P1]}`)
  for (const [tab, said, spoken] of [
    ['Recipe', 'Recipe: the parts the plant\'s own sheet names, at its quantities', 'The recipe holds the parts the plant\'s own sheet names, at its quantities.'],
    ['Inventory', 'Inventory: every input, and the file row it came from', 'The inventory lists every input, and the file row it came from.'],
    ['Results', 'Results: where the cost and the carbon sit', 'Results shows where the cost and the carbon sit.'],
    ['History', 'History: each save, with its figures', 'History keeps each save, with its figures.'],
  ]) {
    await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).click()
    await settle(page, 1200)
    await rec.say(said, '', 4500, false, spoken)
    await scrollDown(1, 500, 1500)
    await page.mouse.wheel(0, -2000)
  }

  await visit('/w/plan')
  const put = page.getByRole('button', { name: 'Put them in the plan' })
  if (await put.count()) {
    await phase('Plan: the plant\'s own recommended cuts', 'The ITAC assessment\'s recommendations, put in the plan by one button.', 4500,
      'The plan starts from the assessment\'s own recommended cuts, put in with one button.')
    await put.click()
    await page.getByText(/cuts from .* are in the plan/).first().waitFor({ timeout: 60000 })
    runLog.steps.push('plan: the recommended cuts put in by "Put them in the plan"')
    await settle(page, 1500)
  }
  t = await screen()
  await phase('Plan: what to change, and what it costs and saves', join(
    read(t, /([\d,.]+ t CO2e a year in \d+ open cuts)/),
    read(t, /(Within \$[\d,]+: [^.]*?avoiding [\d,.]+ t a year)/),
  ), 7000, read(t, /([\d,.]+) t CO2e a year in (\d+) open cuts/)
    ? `Its ${read(t, /([\d,.]+) t CO2e a year in (\d+) open cuts/, 2)} cuts would avoid ${tonnes(read(t, /([\d,.]+) t CO2e a year in \d+ open cuts/))} a year.`
    : 'The plan says what to change, and what it costs and saves.')
  await scrollDown(2)

  await visit('/w/forecast')
  t = await screen()
  await phase('Forecast: what the coming years cost and emit', join(
    read(t, /ENERGY IN (\d{4}) (\$[\d,.]+)/i, 2) && `energy in ${read(t, /ENERGY IN (\d{4})/i)}: ${read(t, /ENERGY IN \d{4} (\$[\d,.]+)/i)}`,
    read(t, /(by \d{4} between \$[\d,]+ and \$[\d,]+ \(\d{4} dollars\))/),
  ), 6500, read(t, /ENERGY IN (\d{4}) (\$[\d,.]+)/i)
    ? `The forecast carries the year forward. Energy in ${read(t, /ENERGY IN (\d{4})/i)} comes to ${dollars(read(t, /ENERGY IN \d{4} (\$[\d,.]+)/i))}.`
    : 'The forecast carries the year forward.')
  await scrollDown(2)

  await visit('/w/reports')
  t = await screen()
  await phase('Reports: what can go to a customer', join(
    read(t, /(\d+ of \d+ ready)/),
    read(t, /Scope 1 and 2 ([\d,.]+ t CO2e)/) && `scope 1 and 2: ${read(t, /Scope 1 and 2 ([\d,.]+ t CO2e)/)}`,
    read(t, /Intensity: ([\d,.]+ kg CO2e per [a-z ]+)\./) && `${read(t, /Intensity: ([\d,.]+ kg CO2e per [a-z ]+)\./)}`,
  ), 6500, read(t, /(\d+) of (\d+) ready/) ? `${read(t, /(\d+) of (\d+) ready/)} of ${read(t, /(\d+) of (\d+) ready/, 2)} reports are ready to go to a customer.` : 'Reports says what can go to a customer.')
  await scrollDown(2)

  await visit('/w/library')
  await phase('Library: each item, its price and its factor, and where each comes from', '', 5500, 'The library lists each item, its price and its factor, and where each one comes from.')
  await scrollDown(2)

  await visit('/w/records')
  t = await screen()
  await phase('Records: every file, what it was read as, and what uses it', join(read(t, /(\d+ files?)[;,]/), read(t, /(none waiting|\d+ needs? you)/)), 5500, 'Records keeps every file, what it was read as, and what uses it.')

  // 3. The plant's waste, by clicks: the hauler's manifests and invoices, placed at the step that makes it.
  keepFolded(page, false)
  await phase('Waste: the hauler\'s manifests and invoices', 'Recorded by their buttons, then placed on the Plant map at the step that makes it.', 5000,
    'Last, the waste hauler\'s manifests and invoices are recorded, then placed on the plant map at the step that makes the waste. This part also plays three times faster.')
  top = 'Waste, by clicks (three times faster)'
  await rec.fast(() => wasteLast({ page, r, base }), 3)
  const moved = runLog.checks.find((c) => /its carbon moves by the waste row/.test(c.name))
  const cost = runLog.checks.find((c) => /its cost does not move with the waste/.test(c.name))
  keepFolded(page, true)
  await visit(`/w/products/${base.id[P1]}`)
  await phase(`${P1}, after the waste is placed`, join(
    moved?.screen && `kg CO2e a piece: ${moved.screen}`,
    cost?.screen && `cost a piece unchanged: $${cost.screen}`,
  ), 7000, 'Once the waste is placed, the product\'s carbon moves by the waste, and its cost does not.')

  const minutes = Math.round((Date.now() - t0) / 60000)
  const passed = runLog.checks.filter((c) => c.ok).length
  await phase('End', join(`built from an empty company by clicks in ${Math.round(built / 60)} minutes`, `${passed} of ${runLog.checks.length} waste checks matched the hand work`, `${minutes} minutes in all, recorded as it ran`), 7000,
    `That is the whole plant, built from an empty company by clicks in ${Math.round(built / 60)} minutes. ${passed} of ${runLog.checks.length} waste checks matched the hand work.`)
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
