// Not a check: every screen's text and a screenshot for the base plant, so a check is written against what a person
// reads, not against the code. Writes dump/<screen>.txt beside the run's summary.
import fs from 'node:fs'
import path from 'node:path'
import { go, keepFolded, screenText, settle } from '../lib/browser.mjs'
import { P1 } from '../lib/hand.mjs'

export default async function dump({ page, r, base }) {
  keepFolded(page) // the words a person sees before asking "Why?"
  const dir = path.join(r.outDir, 'dump')
  fs.mkdirSync(dir, { recursive: true })
  const pid = encodeURIComponent(base.id[P1])
  const screens = ['/w', '/w/site', '/w/site/plant', '/w/site/carbon', '/w/products', `/w/products/${pid}`, '/w/plan', '/w/forecast', '/w/reports', '/w/records', '/w/library']
  for (const s of screens) {
    await go(page, s)
    await settle(page, 2500)
    fs.writeFileSync(path.join(dir, `${s.replace(/[^a-z0-9]+/gi, '_')}.txt`), await screenText(page))
    await r.shot(page, `dump${s}`)
  }
  await go(page, `/w/products/${pid}`)
  await settle(page, 2000)
  for (const t of ['Inventory', 'Results', 'Recipe', 'History']) {
    await page.getByRole('tab', { name: new RegExp(`^${t}`) }).click()
    await settle(page, 1000)
    fs.writeFileSync(path.join(dir, `product_tab_${t}.txt`), await screenText(page))
  }
  r.log(`dumped ${screens.length} screens and 4 product tabs`)
}
