// P6 (doc 17 §3): the five named tiers and the bottom-up step flow stay clear on screen. Read from where the boxes sit
// on the rendered page, not from the data: the key names the patent's five tiers; every drawn box carries one; the first
// step is lowest and the product on top, the site's share beside it and never a step; a step's inputs sit inside its
// card; the drawing's steps are Inventory's, in the same order and with the same figures. Then the words scan's rules
// over every screen, a word count per screen (the baseline for item 4), and a screenshot of each for Shreya to look at.
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, go, keepFolded, screenText, settle, words } from '../lib/browser.mjs'
import { P1 } from '../lib/hand.mjs'
import { SITE } from '../setup/cc0015.mjs'

/** The patent's five tiers, as the plan names them (US 6,490,569; doc 17 §3 P6). */
const FIVE = ['Product', 'Machine/line', 'Subprocess', 'Operation', 'Elemental task']
const norm = (s) => s.replace(/\s*\/\s*/g, '/').trim()
/** Tier words from other schemes (V1's tables, ISO 14040 talk, the map's own kinds) that must not name a tier here. */
const OTHER_TIERS = /\b(main process|sub-process|sub process|unit process|elementary flow|system process|stage|work centre group)\b/i
/** The text with the five tiers' own names taken out, so only other tier words are left to find. */
const withoutTiers = (t) => FIVE.reduce((x, n) => x.replace(new RegExp(n.replace('/', '\\s*/\\s*'), 'gi'), ' '), t)

// The words scan's rules (scripts/demo/screen-words-scan.mjs), kept as they are.
export const RULES = [
  ['builder: V2', /\bV2\b/g], ['builder: case', /\b[Cc]ases?\b/g], ['builder: project', /\b(LCA )?[Pp]rojects?\b/g], ['builder: ITAC', /\bITAC\b/g],
  ['builder: version replaced', /\b[a-z]+\.[a-z]+ (replaced|added|removed)\b/g], ['raw kind', /\b[a-z]+_[a-z_]+\b/g],
  ['float noise', /\d+\.\d*?(\d)\1{5,}\d*|\d+\.\d{7,}/g], ['unformatted number', /(?<![\d,.\-/:A-Za-z])\d{5,}(?![\d,.\-/:])/g], ['money to 4 places', /\$[\d,]*\d{2,}\.\d{4}\b/g], ['1900 date', /\b1900\b/g],
]
/** A hit a screen may show on purpose, each with its reason; read by hand before it is added. */
const ALLOW = [
  // Read on 2026-12-10, first run at 1b3b261. Each is a person's word or a cited source's own name, not builder talk.
  { rule: 'unformatted number', around: /\$[\d,.]+ \d{6} [A-Z][a-z]/, why: 'a 2017 NAICS industry code, printed beside its industry name (Carbon, purchases from spend)' },
  { rule: 'unformatted number', around: /ISO 14044/, why: 'the standard ISO 14044' },
  // Read on 2026-12-25: Reports names the impact methods a pack can be given in.
  { rule: 'unformatted number', around: /EN 15804\+A2/, why: 'the standard EN 15804+A2, one of the impact methods to pick' },
  { rule: 'builder: case', around: /(High|Low) Oil and Gas Supply case/, why: "EIA's Annual Energy Outlook names its cases so" },
  { rule: 'builder: project', around: /Nothing to project:/, why: 'the verb, not a builder word' },
  { rule: 'builder: ITAC', around: /the DOE ITAC workbook/, why: 'the public dataset a person may drop, by its name' },
  // Read on 2026-12-25: Plan's "What stays here" names the plant's own suppliers; this one was typed by the check itself.
  { rule: 'builder: ITAC', around: /Suppliers: Utility \(the ITAC record does not name it\)/, why: "the supplier's name as the check types it (lib/browser.mjs, VENDOR)" },
  { rule: 'builder: project', around: /Project Gigaton|its projects as tonnes|Projects, avoided a year|no reduction project is approved/, why: "a retailer programme's own name and its own word for a reduction" },
  // Not allowed, on purpose: Reports' "add one under Plan, Projects" names a screen parked at R6.1.
]

async function boxOf(loc) { const b = await loc.boundingBox(); if (!b) throw new Error('a box is not drawn'); return b }

export default async function p6({ page, r, base }) {
  const id = base.id[P1]
  await go(page, `/w/products/${encodeURIComponent(id)}`)
  const drawing = page.getByTestId('as-made-drawing')
  await drawing.waitFor({ timeout: 60000 })
  await settle(page, 1000)

  // 1. The key names the five tiers in the plan's words; every drawn box carries one; no other tier word.
  const keyRows = (await page.getByTestId('as-made-tiers').locator('.am-key-row').allInnerTexts()).map(words)
  const named = keyRows.map((t) => norm(t.split(':')[0]))
  r.check('the key names the five tiers', FIVE.every((t) => named.includes(t)) && named.filter((t) => FIVE.includes(t)).length === 5, { screen: named.join('; '), hand: FIVE.join('; ') })
  // textContent: the words as written, before the page's capitals.
  const kickers = (await drawing.locator('.am-card .am-kicker').allTextContents()).map(words)
  const pills = (await drawing.locator('.am-pill').allTextContents()).map(words)
  const isTier = (k) => FIVE.some((t) => norm(k).toLowerCase().startsWith(t.toLowerCase()))
  const untiered = [...kickers.filter((k) => !isTier(k) && !/^Beside it: no tier/i.test(k)), ...pills.filter((p) => !FIVE.includes(norm(p)))]
  r.check('every drawn box carries one of the five tiers', !untiered.length, { screen: [...kickers, ...pills].join(' | '), detail: untiered.join(' | ') || undefined })
  const drawnText = withoutTiers(words(await drawing.innerText()))
  const other = drawnText.match(OTHER_TIERS)
  r.check('no other tier word in the drawing', !other, { detail: other ? `"${other[0]}" in: ${drawnText.slice(Math.max(0, other.index - 60), other.index + 60)}` : undefined })

  // 2. Bottom up, from the boxes' places on the page.
  const steps = drawing.getByTestId('as-made-step')
  const drawn = []
  for (let i = 0; i < (await steps.count()); i++) {
    const s = steps.nth(i)
    drawn.push({ name: words(await s.locator('.am-name').innerText()), fig: words(await s.locator('.am-fig').first().innerText()), box: await boxOf(s) })
  }
  const bySeq = [...drawn].sort((a, b) => Number(a.name.match(/^\d+/)?.[0] ?? 0) - Number(b.name.match(/^\d+/)?.[0] ?? 0))
  const lowToHigh = [...drawn].sort((a, b) => b.box.y - a.box.y)
  r.check('the first step is lowest and each next step above it', bySeq.map((s) => s.name).join(' > ') === lowToHigh.map((s) => s.name).join(' > '), { screen: `bottom to top: ${lowToHigh.map((s) => s.name).join(', ')}`, hand: `the routing's order: ${bySeq.map((s) => s.name).join(', ')}` })
  const product = await boxOf(drawing.locator('.am-card--product'))
  r.check('the product is on top', drawn.every((s) => s.box.y > product.y + product.height - 1), { screen: `product ends at ${Math.round(product.y + product.height)} px; steps start at ${drawn.map((s) => Math.round(s.box.y)).join(', ')} px` })
  const shareCard = drawing.locator('.am-card--share')
  if (await shareCard.count()) {
    const share = await boxOf(shareCard)
    const beside = share.x >= product.x + product.width - 1 && share.y < product.y + product.height && share.y + share.height > product.y
    r.check('the site\'s share sits beside the product, not as a step', beside && !(await shareCard.getAttribute('data-testid')), { screen: `share at x ${Math.round(share.x)}, y ${Math.round(share.y)}; product x ${Math.round(product.x)} to ${Math.round(product.x + product.width)}, y ${Math.round(product.y)}` })
  } else {
    r.check('the site\'s share sits beside the product, not as a step', false, { detail: 'no share card is drawn' })
  }

  // 3. A step's inputs sit inside its card: no drawn box is an input or a rate.
  await page.getByRole('tab', { name: /^Inventory/ }).click()
  const inv = page.getByTestId('inventory')
  await inv.waitFor({ timeout: 30000 })
  const inputs = (await inv.getByTestId('inv-flow').locator('td:first-child').allInnerTexts()).map((t) => words(t).split(/ no price| no factor/)[0])
  await page.getByRole('tab', { name: /^As made/ }).click()
  await drawing.waitFor({ timeout: 30000 })
  const names = (await drawing.locator('.am-card .am-name').allInnerTexts()).map(words)
  const boxed = names.filter((n) => inputs.includes(n) || /rate$/i.test(n))
  r.check('a step\'s inputs and rates sit inside its card, never a box of their own', !boxed.length && (await drawing.locator('.am-card .am-sub').count()) === drawn.length, { screen: names.join(' | '), detail: boxed.join(' | ') || undefined })

  // 4. The drawing's steps are Inventory's, in the same order, with the same figures.
  await page.getByRole('tab', { name: /^Inventory/ }).click()
  await inv.waitFor({ timeout: 30000 })
  const invSteps = (await inv.getByTestId('inv-step').allInnerTexts()).map(words)
  const invNames = invSteps.map((t) => t.match(/^(\d+ .+?) at /)?.[1] ?? t.split(' at ')[0])
  r.check('the drawing\'s steps are Inventory\'s, in the same order', invNames.join(' > ') === bySeq.map((s) => s.name).join(' > '), { screen: `drawing: ${bySeq.map((s) => s.name).join(', ')}`, hand: `Inventory: ${invNames.join(', ')}` })
  const figs = bySeq.map((s, i) => [s.fig.match(/\$[\d,.]+/)?.[0], invSteps[i]?.match(/\$[\d,.]+/)?.[0]])
  r.check('each step\'s figure is the same in the drawing and in Inventory', figs.every(([a, b]) => a && a === b), { screen: figs.map(([a, b]) => `${a} / ${b}`).join('; ') })

  // The Plant map's place kinds are the plant's own words, never a product tier's (Shreya, 2026-12-11: "Operation" on
  // the plant read as a product's step; the product's drawing above keeps the five tiers).
  await go(page, '/w/site/plant')
  const addPlace = page.getByTestId('add-place')
  await addPlace.waitFor({ timeout: 60000 })
  const kinds = (await addPlace.getByLabel('It is a').locator('option').allInnerTexts()).map(words)
  const PLANT_WORDS = ['Line', 'Area', 'Work centre', 'Station']
  const asTier = kinds.filter((k) => FIVE.slice(1).some((t) => norm(t).toLowerCase() === norm(k).toLowerCase()))
  r.check('the Plant map names a place in the plant\'s words, not a product tier\'s', kinds.join(', ') === PLANT_WORDS.join(', ') && !asTier.length, { screen: kinds.join(', '), hand: PLANT_WORDS.join(', '), detail: asTier.length ? `a product tier's name: ${asTier.join(', ')}` : undefined })
  await r.shot(page, 'p6-plant-map')

  // 5 and 6: the words scan's rules over every screen, with what the person typed taken out; words per screen; a
  // screenshot of each.
  const typed = [SITE.name, ...(await page.locator('header, nav').allInnerTexts().catch(() => [])).flatMap((t) => t.split('\n')).filter((l) => /PROMISE_/.test(l))]
  const screens = ['/w', '/w/site', '/w/site/plant', '/w/site/carbon', '/w/site/machines', '/w/products', `/w/products/${encodeURIComponent(id)}`, '/w/plan', '/w/forecast', '/w/forecast/by-month', '/w/records', '/w/reports', '/w/library']
  const counts = {}
  const hits = {}
  for (const s of screens) {
    // The words a person sees before asking "Why?" are counted; the rules then read everything, the working included.
    keepFolded(page)
    await go(page, s)
    await settle(page, 1500)
    let seen = await screenText(page)
    keepFolded(page, false)
    for (const x of typed) seen = seen.split(x).join(' ')
    counts[s] = words(seen).split(' ').filter(Boolean).length
    await settle(page, 300)
    let t = await screenText(page)
    for (const x of typed) t = t.split(x).join(' ')
    const found = []
    for (const [name, re] of RULES) {
      for (const m of t.matchAll(re)) {
        const around = words(t.slice(Math.max(0, m.index - 50), m.index + m[0].length + 50))
        if (ALLOW.some((a) => a.rule === name && a.around.test(around))) continue
        found.push(`${name}: "${m[0]}" in ${around}`)
      }
    }
    hits[s] = [...new Set(found)]
    r.check(`${s}: no builder words or raw codes`, !hits[s].length, { screen: `${hits[s].length} hits, ${counts[s]} words`, detail: hits[s].slice(0, 5).join(' | ') || undefined })
    await r.shot(page, `p6${s}`)
  }
  fs.writeFileSync(path.join(r.outDir, 'words-per-screen.json'), JSON.stringify({ tree: r.meta.tree, counts, hits }, null, 2))
  r.log(`words per screen written to words-per-screen.json (${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')})`)
  // Doc 14 item 4's gate: half the words of b9750a7 on the six screens it names (counted there before the cut).
  const BASE = { '/w': 325, '/w/site': 603, '/w/site/plant': 1382, [`/w/products/${encodeURIComponent(id)}`]: 488, '/w/plan': 345, '/w/forecast': 1367 }
  for (const [s, was] of Object.entries(BASE)) r.check(`${s}: at most half the words it held at b9750a7`, counts[s] != null && counts[s] <= was / 2, { screen: `${counts[s]} words`, hand: `at most ${Math.floor(was / 2)} (was ${was})` })
  r.log('looking at the screenshots is part of this check: they are in screens/')
}
