// T7 (V2 sprint, suggestions on Plan): from an empty company, by clicks. Plan first says what to bring; then the plant's
// energy record, its four waste manifests and the hauler's four invoices (the waste files SIMULATED, tagged inside each)
// are dropped on Records and worked by their own buttons; the list is worked out on Plan; the leak repair's and the spent
// solvent's $ and kg are read off the screen against the hand answer (tests/answers/expert/hand.json, worked by hand.py,
// which shares no code with the app); one is accepted, one rejected with its reason, and Save puts the first among the
// cuts as Proposed. No model is set up here and the screen says so. Nothing is sent anywhere.
import fs from 'node:fs'
import path from 'node:path'
import { CORPUS, dropFiles, go, keepFolded, newCred, saveSite, screenText, settle, signUp, words, workFile } from '../lib/browser.mjs'
import { sameAtShown } from '../lib/figures.mjs'
import { workInvoice, workManifest } from './p4-waste.mjs'
import { RULES } from './p6.mjs'

const HAND = JSON.parse(fs.readFileSync(new URL('../../answers/expert/hand.json', import.meta.url), 'utf8'))
const DIR = path.join(CORPUS, 'base-plant-cc0015')
const ENERGY = 'CC0015-energy-records.xlsx'
const Q = [1, 2, 3, 4]
const MANIFESTS = Q.map((q) => `CC0015-waste-manifest-2023-Q${q}-simulated.json`)
const INVOICES = Q.map((q) => `CC0015-waste-invoice-2023-Q${q}-simulated.pdf`)
/** Read by hand on 2026-12-25: a cited source's or a record's own number or name, printed as it is printed there. */
const OWN = [/NAICS \d{6}/, /manifest \d{9}[A-Z]{3}/, /the ITAC record does not name it/]
const plain = (s) => String(s ?? '').replace(/[$,]/g, '')

const section = (page) => page.getByTestId('plan-suggestions')
const plan = async (page) => { await go(page, '/w/plan'); await section(page).waitFor({ timeout: 60000 }); await settle(page, 1500) }
/** A card's $ and t CO2e as printed. */
async function figures(card) {
  const t = words(await card.locator('.sg-figures').innerText())
  return { text: t, usd: plain(t.match(/\$([\d,.]+) a year/)?.[1]), t: plain(t.match(/([\d,.]+)\s*t CO2e/)?.[1]) }
}

export default async function t7({ page, r }) {
  const tag = `PROMISE_T7_${Date.now().toString(36).toUpperCase()}`
  await signUp(page, { name: `${tag} check`, company: `${tag} plant` }, newCred(tag))
  await saveSite(page, { name: 'Filter plant', state: 'North Carolina', region: 'SRVC' })
  await plan(page)
  const empty = words(await section(page).innerText())
  r.check('Plan, no records: it says there is nothing to work from, and asks for the year\'s bills', /Nothing to work from yet/.test(empty) && /bills/i.test(empty) && !/\$\d/.test(empty), { screen: empty.slice(0, 400) })
  r.check('Plan, no records: no list can be worked out', !(await section(page).getByRole('button', { name: /^Work/ }).count()))
  await r.shot(page, 't7-empty')

  await dropFiles(page, [ENERGY, ...MANIFESTS, ...INVOICES].map((f) => path.join(DIR, f)))
  r.log('dropped the energy record, four manifests and four hauler\'s invoices on Records')
  await workFile(page, ENERGY, { log: (s) => r.log(`records: ${s}`) })
  for (const f of MANIFESTS) await workManifest(page, r, f)
  for (const f of INVOICES) await workInvoice(page, r, f, '5500')

  await plan(page)
  await section(page).getByRole('button', { name: 'Work out the list' }).click()
  await section(page).getByTestId('suggestions-engine').waitFor({ timeout: 120000 }); await settle(page, 1000)
  const said = words(await section(page).innerText())
  r.check('the list says it is the engine\'s own and that no expert was asked', /The engine's own list.*No expert was asked/.test(said), { screen: said.slice(0, 260) })
  r.check('with no model set up, the screen says so', /Ask the expert \(not set up here\)/.test(said))
  const all = section(page).getByRole('button', { name: /^Show all/ })
  if (await all.count()) { await all.click(); await settle(page, 300) }

  const solvent = section(page).getByTestId('suggestion-reuse:UN1268'), h = HAND.cc0015Solvent
  const s = await figures(solvent), sw = words(await solvent.innerText())
  r.check('the spent solvent: $ a year is the hand answer', sameAtShown(s.usd, h.saves), { screen: s.text, hand: `$${h.saves}` })
  r.check('the spent solvent: carbon is the hand answer', sameAtShown(s.t, String(Number(h.kgCo2e) / 1000)), { screen: s.text, hand: `${h.kgCo2e} kg` })
  r.check('the spent solvent: both sides shown, the buying side not known and why', /Not thrown away/.test(sw) && /Not bought again.*not known/.test(sw), { screen: sw.slice(0, 700) })
  r.check('the spent solvent: it says simulated records, and to ask an engineer', /simulated records/.test(sw) && /Ask an engineer before you act on this\./.test(sw))
  const leaks = section(page).getByTestId('suggestion-2.4236'), l = HAND['cc0015 2.4236'], e = await figures(leaks)
  r.check('repairing air leaks: $ a year is the hand answer', sameAtShown(e.usd, l.saves), { screen: e.text, hand: `$${l.saves}` })

  // Every card: a figure has its files and rows; one without a figure says why.
  const cards = section(page).locator('.sg-card'), bad = []
  for (let i = 0; i < (await cards.count()); i++) {
    const c = cards.nth(i), t = words(await c.innerText()), f = await figures(c)
    if (f.usd && !/Your [\d ]*records: \S+/.test(t)) bad.push(`no source: ${t.slice(0, 80)}`)
    if (!f.usd && !/\$ not known/.test(f.text)) bad.push(`no figure and not said: ${t.slice(0, 80)}`)
    if (/not known/i.test(f.text) && !/not (known|give)|No figure|no purchase|does not/i.test(t.replace(f.text, ''))) bad.push(`not known without why: ${t.slice(0, 80)}`)
  }
  r.check('every figure has its file and row, and every figure that is not known says why', !bad.length, { screen: `${await cards.count()} cards`, detail: bad.join(' | ') || undefined })

  // What would go and what stays, before anything is sent; the button to send is shut.
  await section(page).getByRole('button', { name: 'Show the exact text' }).click()
  const exact = await section(page).getByTestId('suggestions-exact').innerText(), stays = words(await section(page).getByTestId('suggestions-stays').innerText())
  const leaked = ['Filter plant', tag, 'CC0015', 'hauler', 'Utility', '.xlsx', 'North Carolina', 'SRVC'].filter((n) => exact.includes(n))
  r.check('the exact text to send holds no name of the company, its site, a supplier or a file', !leaked.length && exact.length > 2000, { screen: `${exact.length} characters`, detail: leaked.join(', ') || undefined })
  r.check('what stays is listed by name', /Filter plant/.test(stays) && /CC0015-energy-records\.xlsx/.test(stays), { screen: stays.slice(0, 400) })
  r.check('with no model set up, nothing can be sent', await section(page).getByRole('button', { name: 'Send this to the expert' }).isDisabled())
  await section(page).getByRole('button', { name: 'Hide the exact text' }).click()

  const text = await screenText(page), hits = RULES.flatMap(([rule, re]) => [...text.matchAll(re)].map((m) => `${rule}: ${words(text.slice(Math.max(0, m.index - 40), m.index + 40))}`).filter((x) => !OWN.some((own) => own.test(x))))
  r.check('the words scan\'s rules hold with every fold open', !hits.length, { detail: hits.slice(0, 6).join(' | ') || undefined })
  r.check('no em dash on the screen', !/\u2014/.test(await section(page).innerText()))
  await r.shot(page, 't7-list')

  // Accept, Reject with a reason, Save.
  await solvent.getByRole('button', { name: /^Accept/ }).click()
  await leaks.getByRole('button', { name: /^Reject/ }).click()
  const save = section(page).getByRole('button', { name: /^Save 2 decisions/ })
  r.check('a rejection with no reason cannot be saved', await save.isDisabled())
  await leaks.getByLabel('Why you reject it').fill('Done last year')
  const name = words(await solvent.locator('.sg-name').innerText())
  await save.click()
  await section(page).getByRole('status').filter({ hasText: 'Saved: 1 accepted' }).waitFor({ timeout: 60000 }); await settle(page, 2500)
  const row = page.getByTestId('plan-cuts').getByRole('row').filter({ hasText: name }).first()
  const cut = words(await row.innerText().catch(() => ''))
  r.check('Save: the accepted one is among the cuts as Proposed, with the card\'s $ and carbon', /Proposed/.test(cut) && plain(cut).includes('20412') && /19\.370/.test(cut), { screen: cut, hand: `$${h.saves}, ${h.kgCo2e} kg` })
  r.check('the rejected one keeps its reason', /Done last year/.test(words(await section(page).innerText())))
  await r.shot(page, 't7-saved')

  keepFolded(page); await plan(page)
  r.log(`Plan with a list decided, folded: ${words(await screenText(page)).split(' ').length} words`)
  keepFolded(page, false)
}
