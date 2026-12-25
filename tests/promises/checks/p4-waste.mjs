// P4's waste part (doc 14 R6.14 item 3; doc 17 P4), P4's last journey on the base plant: its four e-Manifests and the
// hauler's four invoices (SIMULATED, D1) dropped on Records as a person drops them, the waste's density answered with
// the hand work's (NIOSH, Stoddard solvent, 0.78 kg/L), the invoices posted to 5500; Home before the waste has a place;
// the waste placed at Machining; then product 1's step panel and Home, against the hand set
// (research/v2/redesign/answer-sets/waste: waste-hand.py, its run waste-hand.out.txt) and the P&L file's own line 6130.
// Shreya, 2026-12-10: steps carry waste carbon only, at $0; the hauler's dollars stay in the P&L's 6130 Refuse removal,
// which Pools spreads over the products; Home asks only for the kg no step carries.
import fs from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import XLSX from 'xlsx'
import { CORPUS, api, dropFiles, go, ok, openFile, screenText, settle, words } from '../lib/browser.mjs'
import { cc0015Hand, P1 } from '../lib/hand.mjs'
import { productHolds, sameAtShown } from '../lib/figures.mjs'
import { productHeader } from '../lib/screen.mjs'

const DIR = path.join(CORPUS, 'base-plant-cc0015')
const SET = path.join(process.env.LCA_ROOT ?? '', 'research', 'v2', 'redesign', 'answer-sets', 'waste')
const Q = [1, 2, 3, 4]
const MANIFESTS = Q.map((q) => `CC0015-waste-manifest-2023-Q${q}-simulated.json`)
const INVOICES = Q.map((q) => `CC0015-waste-invoice-2023-Q${q}-simulated.pdf`)
const NIOSH = '0.78'
const LABEL = 'Waste UN1268'
const plain = (s) => String(s ?? '').replace(/[$,]/g, '')

/** The hand set's run, and the P&L file's own refuse line. */
export function wasteHand() {
  const t = fs.readFileSync(path.join(SET, 'waste-hand.out.txt'), 'utf8')
  const m = (re, what) => { const x = t.match(re); if (!x) throw new Error(`waste-hand.out.txt: no ${what}`); return x }
  const kg = m(/kg at 0\.78 kg\/L ([\d.]+) \(to the kg \d+, shown ([\d.]+)\)/, 'kg')
  const perHour = m(/kg per hour \(9 dp\) ([\d.]+)/, 'kg per hour')[1]
  const factor = m(/factor per kg \(12 dp\) ([\d.]+)/, 'factor')[1]
  const p1 = m(/P1 per one: ([\d.]+) h x [\d.]+ = ([\d.]+) kg; .*kg CO2e ([\d.]+)/, 'P1 per one')
  const book = XLSX.read(fs.readFileSync(path.join(DIR, 'CC0015-profit-and-loss-simulated.xlsx')))
  const rows = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1, defval: null })
  const refuse = rows.find((r) => r.some((c) => String(c ?? '').trim() === '6130'))
  if (!refuse) throw new Error('the P&L file has no line 6130')
  const amount = refuse.filter((c) => typeof c === 'number').pop()
  const name = refuse.find((c) => typeof c === 'string' && /refuse/i.test(c))
  return { kg: kg[1], kgShown: kg[2], perHour, factor, p1: { hours: p1[1], kg: p1[2], co2e: p1[3] }, refuse: { name, amount: new Decimal(amount).toFixed(2) } }
}

const buttonsIn = async (loc) => (await loc.getByRole('button').allInnerTexts().catch(() => [])).map(words).filter(Boolean)

const esc = (x) => String(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const POSTS = /^(Post\b|Put .* in the books|Record the manifest|Approve)/

/** A manifest's steps by its buttons: the density answered as asked (Save answers). Returns whether its pane then
 * offers a way to put it in the books, and what it says. */
export async function workManifest(page, r, name) {
  let pane = await openFile(page, name)
  let said = words(await pane.innerText())
  r.log(`${name}: the pane says "${said.slice(0, 200)}"; buttons ${(await buttonsIn(pane)).join(', ')}`)
  if (/what is its density/i.test(said)) {
    const q = pane.locator('div', { has: page.locator('p', { hasText: /what is its density/i }) }).last()
    await q.getByRole('textbox').first().fill(NIOSH)
    await pane.getByRole('button', { name: 'Save answers' }).click()
    await settle(page, 2500)
    pane = await openFile(page, name); said = words(await pane.innerText())
    r.log(`${name}: density ${NIOSH} kg/L typed (NIOSH, Stoddard solvent, the hand work's), Save answers; then "${said.slice(0, 160)}"`)
  }
  const buttons = await buttonsIn(pane)
  const post = buttons.find((b) => POSTS.test(b))
  if (post) {
    await pane.getByRole('button', { name: post }).first().click(); await settle(page, 2500)
    r.log(`${name}: ${post}`)
  }
  return { posted: !!post, said: said.match(/Read as waste manifest[^.]*\.?[^.]*/)?.[0] ?? said.slice(0, 160), buttons }
}

/** A supplier invoice's steps by its buttons: Confirm as read on Records, then the Review queue's own review (the
 * vendor added, each line's account set, Save, Approve and post). Returns what the review said when it was done. */
export async function workInvoice(page, r, name, account) {
  let pane = await openFile(page, name)
  const asRead = pane.getByRole('button', { name: 'Confirm as read' })
  if ((await asRead.count()) && !(await asRead.first().isDisabled())) {
    await asRead.first().click(); await settle(page, 2500)
    pane = await openFile(page, name)
    r.log(`${name}: Confirm as read; then "${words(await pane.innerText()).slice(0, 220)}"`)
  }
  await go(page, '/w/records/documents'); await settle(page, 1200)
  const open = page.getByRole('button', { name: new RegExp(`^(Review|Open) ${esc(name)}$`) })
  if (!(await open.count())) { r.log(`${name}: no Review button for it on the Review queue`); return null }
  await open.first().click(); await settle(page, 1500)
  const review = page.getByRole('region', { name: `Review ${name}` })
  await review.waitFor({ timeout: 30000 })
  const HAULER = 'Hazardous waste hauler (simulated)'
  const addThem = review.getByRole('button', { name: 'Add them as a vendor' })
  const vendor = review.locator('select').filter({ has: page.locator('option', { hasText: /^Choose/ }) }).first()
  const known = (await vendor.count()) ? await vendor.locator('option').evaluateAll((os, h) => os.find((o) => (o.textContent ?? '').trim() === h)?.value ?? null, HAULER) : null
  if (await addThem.count()) { await addThem.click(); await settle(page, 1500); r.log(`${name}: Add them as a vendor`) }
  else if (known != null) { await vendor.selectOption(known); r.log(`${name}: vendor "${HAULER}" chosen`) }
  else if (await review.getByLabel(/^Or a new vendor, named/).count()) {
    await review.getByLabel(/^Or a new vendor, named/).fill(HAULER)
    await review.getByRole('button', { name: 'Add the vendor' }).click(); await settle(page, 1500)
    r.log(`${name}: the vendor named "Hazardous waste hauler (simulated)", as the API journey names it`)
  }
  const accts = review.locator('select[aria-label$=", Account"]')
  for (let i = 0; i < (await accts.count()); i++) {
    const el = accts.nth(i)
    const v = await el.locator('option').evaluateAll((os, a) => os.find((o) => (o.textContent ?? '').trim().startsWith(`${a} `))?.value ?? null, account)
    if (v != null && (await el.inputValue()) !== v) { await el.selectOption(v); r.log(`${name}: line ${i + 1}, account ${account}`) }
  }
  const save = review.getByRole('button', { name: 'Save', exact: true })
  if ((await save.count()) && !(await save.isDisabled())) { await save.click(); await settle(page, 2000) }
  const approve = review.getByRole('button', { name: 'Approve and post' })
  const why = words(await review.locator('[id^="approve-why-"]').innerText().catch(() => ''))
  if ((await approve.count()) && !(await approve.isDisabled())) {
    await approve.click(); await settle(page, 2500)
    const done = words(await page.getByRole('main').innerText()).match(/(Approved|Confirmed)[^.]*\./)?.[0] ?? ''
    r.log(`${name}: Approve and post; "${done}"`)
    return done || 'approved'
  }
  r.log(`${name}: Approve and post is shut: "${why}"; the review says "${words(await review.innerText()).slice(0, 400)}"`)
  return null
}

/** Home's waste line, as a person reads it. */
async function homeWaste(page) {
  await go(page, '/w'); await settle(page, 1500)
  const t = words(await screenText(page))
  // "Waste: 4 waste manifests shipped in 2023, 5,521.40 kg: 5,521.40 kg no step carries: confirm where UN1268 is made on
  // the Plant map" (the README's words); read to its end, the decimals' points included.
  return { line: t.match(/\d+ waste manifests? shipped in \d{4}(?:[^.]|\.\d)*?(?:on the Plant map|(?<!\d)\.(?!\d))/i)?.[0] ?? null, scope3: /scope 3 waste/i.test(t), text: t }
}

export async function wasteLast({ page, r, base }) {
  const hand = wasteHand()
  const id = base.id[P1]
  const before = await productHeader(page, id)

  await dropFiles(page, [...MANIFESTS, ...INVOICES].map((f) => path.join(DIR, f)))
  r.log(`dropped the four e-Manifests and the hauler's four invoices on Records`)
  const m = []
  for (const f of MANIFESTS) m.push([f, await workManifest(page, r, f)])
  // Records: once its density is given, a manifest can be put in the books by a person (Home counts the books' manifests).
  const unposted = m.filter(([, x]) => !x.posted)
  r.check('Records: each manifest, its density answered, can be put in the books by its own button', !unposted.length, { screen: unposted.length ? `${unposted.length} of 4 say "${unposted[0][1].said}" with buttons: ${unposted[0][1].buttons.join(', ') || 'none'}` : 'all four posted', detail: unposted.length ? 'put in the books below through the route the pane would call (POST /api/w/files/:id/post), so the rest is still checked' : undefined })
  if (unposted.length) {
    const files = (await ok(page, 'GET', '/files')).files
    for (const [f] of unposted) {
      const id = files.find((x) => x.name === f)?.id
      const res = await api(page, 'POST', `/files/${id}/post`, {})
      r.log(`${f}: posted through POST /api/w/files/${id}/post (${res.status}${res.status >= 400 ? `: ${JSON.stringify(res.json).slice(0, 200)}` : ''})`)
    }
  }
  const inv = []
  for (const f of INVOICES) inv.push([f, await workInvoice(page, r, f, '5500')])
  const notPosted = inv.filter(([, x]) => !x)
  r.check("Records and the Review queue: each hauler's invoice approved and posted to 5500 by its buttons", !notPosted.length, { screen: notPosted.length ? `${notPosted.length} of 4 not posted (see the log)` : inv.map(([, x]) => x).join(' | ').slice(0, 300) })

  // Home, before the waste has a place: it asks for the kg no step carries, and for nothing in dollars.
  const h0 = await homeWaste(page)
  r.check('Home: the manifests\' kg no step carries, asked by name', !!h0.line && h0.line.includes(`${Number(hand.kgShown).toLocaleString('en-US', { minimumFractionDigits: 2 })} kg no step carries`) && /UN1268/.test(h0.line), { screen: h0.line ?? 'no waste line on Home', hand: `${hand.kgShown} kg no step carries: confirm where UN1268 is made` })
  r.check('Home: the waste line asks only for kg, never the hauler\'s dollars', !!h0.line && !/\$/.test(h0.line), { screen: h0.line })
  await r.shot(page, 'p4-home-waste-before')

  // The Plant map, where Home sends the person: a way to confirm where UN1268 is made.
  await go(page, '/w/site/plant'); await settle(page, 1500)
  const mapText = words(await screenText(page))
  const control = page.getByRole('button', { name: /UN1268|waste/i })
  r.check('the Plant map lets a person place UN1268 (Home sends them there)', (await control.count()) > 0, { screen: mapText.match(/.{0,80}UN1268.{0,80}/)?.[0] ?? 'UN1268 is not on the Plant map', detail: (await control.count()) ? undefined : 'no button names the waste; placed below through the route the Plant map would call, so the rest is still checked' })
  await r.shot(page, 'p4-plant-map-waste')
  const state = await ok(page, 'GET', '/plant-map/waste')
  const s = state.waste?.streams?.find((x) => x.key === 'UN1268')
  if (!s?.proposal) throw new Error(`no proposal for UN1268: ${JSON.stringify(state).slice(0, 300)}`)
  if (await control.count()) {
    await control.first().click(); await settle(page, 2000)
    r.log('Plant map: UN1268 placed by its button')
  } else {
    const res = await api(page, 'POST', `/plant-map/waste/${encodeURIComponent('UN1268')}/place`, { placeId: s.proposal.placeId, basis: s.proposal.basis })
    r.log(`placed UN1268 at ${s.proposal.place} per ${s.proposal.basis} through POST /api/w/plant-map/waste/UN1268/place (${res.status})`)
  }

  // Product 1's Machining: the waste is a row like any other, carbon only, $0, and it names where the dollars sit.
  await go(page, `/w/products/${encodeURIComponent(id)}`)
  await page.getByTestId('as-made-drawing').waitFor({ timeout: 60000 })
  await settle(page, 800)
  await page.getByTestId('as-made-step').filter({ hasText: 'Machining' }).first().click()
  const panel = page.getByTestId('operation-editor')
  await panel.waitFor({ timeout: 30000 }); await settle(page, 500)
  const row = panel.getByTestId('step-flow').filter({ hasText: LABEL }).first()
  const t = (await row.count()) ? words(await row.innerText()) : null
  r.check('product 1, Machining: the waste shows in the panel as a row like any other', !!t, { screen: t?.slice(0, 200) ?? `rows: ${(await panel.getByTestId('step-flow').allInnerTexts()).map((x) => words(x).slice(0, 40)).join(' | ')}` })
  await r.shot(page, 'p4-waste-row')
  if (t) {
    const per = t.match(/Machining, ([\d.]+) kg per hour there x ([\d.]+) h per one made/)
    r.check('the waste row: kg per hour at Machining x hours per one made', !!per && per[1] === hand.perHour && per[2] === hand.p1.hours, { screen: per?.[0] ?? t.slice(0, 200), hand: `${hand.perHour} kg per hour x ${hand.p1.hours} h` })
    const c = t.match(/Carbon: ([\d.,]+)\s*kg\s*x\s*([\d.,]+)[^=]*=\s*([\d.,]+)/)
    r.check('the waste row: carbon = its kg x the factor, as shown', !!c && productHolds(plain(c[1]), plain(c[2]), plain(c[3])), { screen: c?.[0] ?? t.slice(0, 200) })
    r.check('the waste row: its kg is the hand work\'s', !!c && sameAtShown(plain(c[1]), hand.p1.kg), { screen: c?.[1], hand: hand.p1.kg })
    r.check('the waste row: its factor is the hand work\'s', !!c && sameAtShown(plain(c[2]), hand.factor), { screen: c?.[2], hand: hand.factor })
    r.check('the waste row: its carbon is the hand work\'s', !!c && sameAtShown(plain(c[3]), hand.p1.co2e), { screen: c?.[3], hand: hand.p1.co2e })
    const cost = t.match(/Cost: ([^]*?)(?= Factor:| Price:| Amount:| From its place|$)/)?.[1] ?? ''
    r.check('the waste row: $0 on the step', /\$0(?:\.0+)?\b/.test(cost), { screen: cost.slice(0, 200) })
    const held = `${hand.refuse.amount}`
    r.check('the waste row: it names the P&L line that holds the hauler\'s dollars, spread by Pools', /6130/.test(cost) && plain(cost).includes(held) && /Pools/.test(cost), { screen: cost.slice(0, 240), hand: `P&L 6130 ${hand.refuse.name} ($${Number(held).toLocaleString('en-US', { minimumFractionDigits: 2 })})` })
  }
  const after = await productHeader(page, id)
  r.check('product 1: its cost does not move with the waste', after.cost === before.cost, { screen: after.cost, hand: before.cost })
  // From the hand's exact kg where the page showed it before the waste (the other last journeys move cost, not carbon).
  const was = sameAtShown(before.kg, cc0015Hand().products[P1].kg) ? cc0015Hand().products[P1].kg : before.kg
  const kgHand = new Decimal(String(was).replace(/,/g, '')).plus(hand.p1.co2e).toString()
  r.check('product 1: its carbon moves by the waste row, and nothing else', sameAtShown(after.kg, kgHand), { screen: `${before.kg} to ${after.kg}`, hand: `${was} + ${hand.p1.co2e} = ${kgHand}` })

  // Home, once every kg has a place: no waste line.
  const h1 = await homeWaste(page)
  r.check('Home: once placed, it asks for no waste', !h1.line, { screen: h1.line ?? 'no waste line' })
}
