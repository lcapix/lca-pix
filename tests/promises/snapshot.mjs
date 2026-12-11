#!/usr/bin/env node
// CC0015 as the screens see it, saved as JSON (a tool to write a screen against real figures, not a check): the base
// plant built by routes, the plant's recommended cuts put in the plan, its waste recorded and placed by clicks, then
// what the Site, Plant map, Pools and waste routes answer, and a screenshot of the Plant map in each view.
//
//   node tests/promises/stack.mjs --env .env.tests.local --no-build --runner snapshot.mjs -- --out DIR [--no-waste]
import fs from 'node:fs'
import path from 'node:path'
import { BASE, launch, newPage, ok, settle } from './lib/browser.mjs'
import { buildCC0015 } from './setup/cc0015.mjs'
import { wasteLast } from './checks/p4-waste.mjs'

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d }
const OUT = path.resolve(arg('out', path.join(process.cwd(), 'tests', 'promises', 'out', `snapshot-${new Date().toISOString().replace(/[:.]/g, '-')}`)))
fs.mkdirSync(OUT, { recursive: true })
const steps = []
const r = { log: (s) => steps.push(s), check: (name, okay, info = {}) => steps.push(`${okay ? 'ok' : 'NOT OK'}: ${name}${okay ? '' : ` (${info.screen ?? ''})`}`), shot: async () => {}, section: () => {}, waits: () => {} }

const browser = await launch()
const { page } = await newPage(browser)
let code = 0
try {
  const base = await buildCC0015(page, { mode: 'routes', tag: 'SNAPSHOT', r })
  await page.goto(BASE + '/w/plan'); await settle(page, 800)
  const put = page.getByRole('button', { name: 'Put them in the plan' })
  if (await put.count()) { await put.click(); await page.getByText(/cuts from .* are in the plan/).first().waitFor({ timeout: 60000 }) }
  if (!process.argv.includes('--no-waste')) await wasteLast({ page, r, base })
  for (const [name, p] of [['site', '/site'], ['plant-map', '/plant-map'], ['pools', '/plant-map/pools'], ['waste', '/plant-map/waste'], ['products', '/products']]) {
    fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify(await ok(page, 'GET', p), null, 2))
  }
  await page.goto(BASE + '/w/site/plant'); await settle(page, 2500)
  await page.screenshot({ path: path.join(OUT, 'plant-map.png'), fullPage: true })
  const flow = page.getByTestId('site-flow')
  if (await flow.count()) {
    await flow.screenshot({ path: path.join(OUT, 'flow-cost.png') })
    await flow.getByRole('radio', { name: 'Carbon' }).or(flow.getByRole('button', { name: 'Carbon' })).first().click()
    await page.waitForTimeout(600)
    await flow.screenshot({ path: path.join(OUT, 'flow-carbon.png') })
  } else steps.push('no site flow on the Plant map')
  // The tier map under the overview: open, then its first fold shut.
  const tiers = page.locator('section.pm-work')
  if (await tiers.count()) {
    await tiers.scrollIntoViewIfNeeded()
    await tiers.screenshot({ path: path.join(OUT, 'tier-map.png') })
    const fold = tiers.locator('button.pm-fold[aria-label^="Fold "]').first()
    if (await fold.count()) {
      steps.push(`folded: ${await fold.getAttribute('aria-label')}`)
      await fold.click(); await page.waitForTimeout(500)
      await tiers.screenshot({ path: path.join(OUT, 'tier-map-folded.png') })
    } else steps.push('no fold handle on the tier map')
  } else steps.push('no tier map on the Plant map')
} catch (e) {
  steps.push(`stopped: ${String(e?.stack ?? e).slice(0, 1500)}`)
  code = 1
} finally {
  fs.writeFileSync(path.join(OUT, 'steps.txt'), steps.join('\n'))
  await browser.close()
  console.log(`snapshot: ${OUT}`)
  process.exit(code)
}
