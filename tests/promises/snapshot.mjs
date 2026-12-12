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
  // The tier map (her redesign 2026-12-11): one map, cost then carbon, the whole of it in view; then a work centre and
  // an input picked (its panel, its branch lit); then its first fold shut.
  const tiers = page.locator('section.pm-work')
  if (await tiers.count()) {
    await tiers.scrollIntoViewIfNeeded()
    const map = page.getByTestId('plant-map')
    await map.getByRole('button', { name: 'Fit' }).click(); await page.waitForTimeout(400)
    for (const mode of ['Cost', 'Carbon']) {
      await map.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: mode, exact: true }).click()
      await page.waitForTimeout(600)
      await tiers.screenshot({ path: path.join(OUT, `tier-map-${mode.toLowerCase()}.png`) })
      steps.push(`${mode}: ${(await map.locator('.pm-node').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ')).join(' | ')}`)
    }
    for (const [mode, name] of [['Cost', 'Machining'], ['Carbon', 'Electricity']]) {
      await map.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: mode, exact: true }).click()
      const box = map.locator('.pm-node').filter({ hasText: name }).first()
      if (await box.count()) {
        await box.click(); await page.waitForTimeout(500)
        await tiers.screenshot({ path: path.join(OUT, `tier-map-${mode.toLowerCase()}-${name.toLowerCase()}.png`) })
        steps.push(`${mode}, ${name} picked: ${(await map.locator('.pm-panel').innerText().catch(() => '')).replace(/\s+/g, ' ')}`)
        await map.locator('.pm-panel').getByRole('button', { name: 'Close' }).click(); await page.waitForTimeout(300)
      } else steps.push(`no ${name} box`)
    }
    const fold = tiers.locator('button.pm-fold[aria-label^="Fold "]').first()
    if (await fold.count()) {
      steps.push(`folded: ${await fold.getAttribute('aria-label')}`)
      await fold.click(); await page.waitForTimeout(500)
      await tiers.screenshot({ path: path.join(OUT, 'tier-map-folded.png') })
    } else steps.push('no fold handle on the tier map')
  } else steps.push('no tier map on the Plant map')

  // One real edit, and what the page says it moved (2026-12-11): the rest's cost shared by units made instead of
  // machine hours, by the places editor's own select and Save keys.
  const keys = page.getByTestId('rest-keys').first()
  if (await keys.count()) {
    await keys.scrollIntoViewIfNeeded()
    await keys.getByLabel("Share the rest's cost by").selectOption('made')
    await keys.getByRole('button', { name: 'Save keys' }).click()
    const moved = page.getByTestId('what-moved')
    await moved.waitFor({ timeout: 60000 })
    await settle(page, 800)
    steps.push(`what moved: ${(await moved.innerText()).replace(/\n+/g, ' | ')}`)
    await moved.scrollIntoViewIfNeeded()
    await page.getByTestId('plant-places').screenshot({ path: path.join(OUT, 'what-moved.png') })
  } else steps.push('no sharing keys on the Plant map')
} catch (e) {
  steps.push(`stopped: ${String(e?.stack ?? e).slice(0, 1500)}`)
  code = 1
} finally {
  fs.writeFileSync(path.join(OUT, 'steps.txt'), steps.join('\n'))
  await browser.close()
  console.log(`snapshot: ${OUT}`)
  process.exit(code)
}
