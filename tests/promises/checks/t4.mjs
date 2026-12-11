// T4 (doc 17 §5 and §8): the fresh plant before release. DOE ITAC assessment NC0656 (North Carolina, fiscal year 2021,
// saw blades, NAICS 332216), a plant no gate has used, Shreya's pick on 2026-12-10. Its two files are the record's own
// cells, assembled from corpus/itac/ITAC_Database_20260830.xlsx by scripts/corpus/itac-annual.mjs (ASSESS row 11836)
// and scripts/corpus/itac-recommendations.mjs (RECC rows 87617 to 87620), no value added or changed. They are kept
// outside corpus/itac, as WV0699 is, so no build session is pointed at them.
//
// Run by clicks from an empty company, as a person: the two files dropped on Records, each step a file asks for done by
// its own buttons, the energy posted, the product made from the site's production on Products, the cuts put in the plan
// by Plan's own offer. Then each screen's figures against the record and the cited factors (worked below, with none of
// the app's code), and what Records read of each file and what it said, written to t4-record.md in the run's folder.
import fs from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import { CORPUS, dropFiles, go, newCred, ok, saveSite, screenText, settle, signUp, words, workFile } from '../lib/browser.mjs'
import { sameAtShown } from '../lib/figures.mjs'
import { cell, productHeader, tablesWith } from '../lib/screen.mjs'
import { recordsRows, statement } from './p5.mjs'

const DIR = process.env.T4_FILES || path.resolve(CORPUS, '..', 'research', 'v2', 'redesign', 't4-fresh-plant', 'files')
const FILES = ['NC0656-annual-records.xlsx', 'NC0656-recommendations.xlsx'].map((f) => path.join(DIR, f))
const FORBIDDEN = [/epd-heldout/, /WV0699/i, /CC0028/i]
const SITE = { name: 'ITAC NC0656', state: 'North Carolina', region: 'SRVC' }

// The hand work. The record (ASSESS row 11836, FY2021): electricity EC 12,091,670 kWh $853,779; demand ED 37,653
// kW-month-year $147,031; fees EF $43,971; natural gas E2 4,731 MMBtu $38,992; one product, Saw blades, 12,000,000 at
// ITAC unit code 1 (pieces), 8,400 production hours. Factors as the ITAC answer set gives them
// (research/v2/redesign/answer-sets/itac-tt0355-gt1003.md; lib/carbon/factors.ts, AR6 GWPs CH4 27.0, N2O 273):
//   electricity, eGRID SRVC: (590.2 + 0.045 x 27.0 + 0.006 x 273) lb/MWh x 0.45359237 / 1000 = 0.26900431580561 kg/kWh
//   natural gas, EPA Hub Table 1: 53.06 + 1.0 x 27.0 / 1000 + 0.10 x 273 / 1000 = 53.1143 kg/MMBtu
// Electricity 12,091,670 x 0.26900431580561 = 3,252,711.415297 kg (scope 2); gas 4,731 x 53.1143 = 251,283.7533 kg
// (scope 1); the site's year 3,503,995.168597 kg. Energy cost 853,779 + 147,031 + 43,971 + 38,992 = $1,083,773. The one
// product takes the whole site: $1,083,773 / 12,000,000 = $0.090314417 a piece; 3,503,995.168597 / 12,000,000 =
// 0.291999597 kg a piece.
// The cuts (RECC), each alone, ITAC's own cost and $ saved; kg saved = units conserved x the site's factor for the
// stream; demand (ED) conserves no energy, so it saves no kg:
//   1 ARC 2.2437 $44,289, saves $21,457, 2,604 MMBtu gas: 138,309.6372 kg
//   2 ARC 2.8114 $500, saves $39,666, 10,042 kW-month demand: 0 kg
//   3 ARC 2.4239 $2,048, saves $10,304, 145,950 kWh: 39,261.179892 kg
//   4 ARC 2.9114 $111,000 (rebate: yes), saves $8,472 (120,000 kWh) and $4,740 (1,200 kW-month demand): 32,280.517897 kg
const ELEC_F = new Decimal('590.2').plus(new Decimal('0.045').times(27)).plus(new Decimal('0.006').times(273)).times('0.45359237').div(1000)
const GAS_F = new Decimal('53.06').plus(new Decimal('1.0').times(27).div(1000)).plus(new Decimal('0.10').times(273).div(1000))
const ELEC_KG = new Decimal(12091670).times(ELEC_F)
const GAS_KG = new Decimal(4731).times(GAS_F)
const SITE_KG = ELEC_KG.plus(GAS_KG)
const COST = new Decimal(853779).plus(147031).plus(43971).plus(38992)
const PIECES = 12000000
export const HAND = {
  energy: [
    { what: 'electricity used', qty: '12091670', unit: 'kWh', usd: '853779' },
    { what: 'electricity demand', usd: '147031' },
    { what: 'electricity fees', usd: '43971' },
    { what: 'natural gas', qty: '4731', unit: 'MMBtu', usd: '38992' },
  ],
  kg: { electricity: ELEC_KG.toString(), gas: GAS_KG.toString(), site: SITE_KG.toString() },
  cost: COST.toString(),
  product: { name: 'Saw blades', pieces: PIECES, usdEach: COST.div(PIECES).toString(), kgEach: SITE_KG.div(PIECES).toString() },
  cuts: [
    { n: 1, cost: '44289', saved: ['21457'], kg: new Decimal(2604).times(GAS_F).toString() },
    { n: 2, cost: '500', saved: ['39666'], kg: '0' },
    { n: 3, cost: '2048', saved: ['10304'], kg: new Decimal(145950).times(ELEC_F).toString() },
    { n: 4, cost: '111000', saved: ['8472', '4740'], kg: new Decimal(120000).times(ELEC_F).toString() },
  ],
}

const whole = (x) => Number(x).toLocaleString('en-US')
/** Every figure on a screen written with a unit (money as "$1,234"), and the first that is the hand figure at the
 * screen's own rounding, with the words around it. */
function finds(text, hand, unit) {
  const re = unit === '$'
    ? /(−|-)?\$(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?/g
    : new RegExp(`(−|-)?(\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.(\\d+))?\\s*${unit}`, 'g')
  const all = [...String(text).matchAll(re)].map((m) => ({ text: m[0], value: `${m[1] ? '-' : ''}${m[2].replace(/,/g, '')}${m[3] ? `.${m[3]}` : ''}`, at: m.index }))
  const hit = all.find((x) => sameAtShown(x.value, hand))
  return { hit: hit ?? null, near: hit ? words(String(text).slice(Math.max(0, hit.at - 70), hit.at + hit.text.length + 30)) : null, all: all.map((x) => x.text) }
}
/** A carbon figure, shown in kg or in tonnes. */
function findsCarbon(text, kg) {
  const k = finds(text, kg, 'kg')
  if (k.hit) return k
  const t = finds(text, new Decimal(kg).div(1000).toString(), 't(?:onnes)?\\b')
  return t.hit ? t : { hit: null, near: null, all: [...k.all, ...t.all] }
}

export default async function t4({ page, r }) {
  const record = { started: new Date().toISOString(), files: FILES, steps: [], records: [], panes: {}, screens: {} }
  const log = (s) => { record.steps.push(s); r.log(s) }
  for (const f of FILES) {
    if (FORBIDDEN.some((re) => re.test(f))) throw new Error(`${f} is never opened`)
    if (!fs.existsSync(f)) throw new Error(`${f} is missing: assemble it with scripts/corpus/itac-annual.mjs and itac-recommendations.mjs (ITAC_OUT=${DIR})`)
  }

  // 1. An empty company, its site, and what Plan and Forecast tell a person before any file.
  const tag = `PROMISE_T4_${Date.now().toString(36).toUpperCase()}`
  await signUp(page, { name: `${tag} check`, company: `${tag} fresh plant NC0656` }, newCred(tag))
  await saveSite(page, SITE)
  log('a new company signed up (emailed link, second factor), its site saved: North Carolina, SRVC')
  for (const s of ['/w/plan', '/w/forecast']) {
    await go(page, s); await settle(page, 1500)
    record.screens[`${s} before any file`] = words(await screenText(page))
  }

  // 2. The two files dropped on Records, each step a file asks for by its buttons (confirm the reading; post, naming the
  // utility the record does not name).
  await dropFiles(page, FILES)
  log(`dropped ${FILES.length} files on Records: ${FILES.map((f) => path.basename(f)).join(', ')}`)
  for (const f of (await ok(page, 'GET', '/files')).files) await workFile(page, f.name, { log: (s) => log(`records: ${s}`) })

  // 3. The product from the site's production, by Products' own button.
  await go(page, '/w/products'); await settle(page, 1500)
  const fromSite = page.getByRole('button', { name: /^From the site/ })
  const offered = (await fromSite.count()) ? words(await fromSite.first().innerText()) : null
  r.check('Products offers the product from the site\'s production, named as the record names it', !!offered && offered.includes('Saw blades'), { screen: offered ?? 'no "From the site" button', hand: 'From the site\'s production (Saw blades)' })
  if (offered) {
    await fromSite.first().click()
    await page.getByText('Saw blades').first().waitFor({ timeout: 120000 })
    await settle(page, 1500)
    log(`products: "${offered}" clicked`)
  }

  // 4. The cuts, put in the plan by Plan's own offer.
  await go(page, '/w/plan'); await settle(page, 1500)
  const offer = page.getByTestId('plan-waiting')
  const offerSaid = (await offer.count()) ? words(await offer.innerText()) : null
  r.check('Plan offers the recommendations file\'s 4 cuts, read and confirmed', /NC0656-recommendations\.xlsx: 4 recommended cuts/.test(offerSaid ?? ''), { screen: offerSaid ?? 'no offer on Plan', hand: 'NC0656-recommendations.xlsx: 4 recommended cuts, read and confirmed.' })
  const put = page.getByRole('button', { name: 'Put them in the plan' })
  if (await put.count()) {
    await put.first().click()
    const done = page.getByText(/cuts from .* are in the plan/).first()
    await done.waitFor({ timeout: 60000 })
    const said = words(await done.innerText())
    r.check('Plan puts the 4 cuts in', /^4 cuts from NC0656-recommendations\.xlsx are in the plan/.test(said), { screen: said })
    log('plan: "Put them in the plan" clicked')
    await settle(page, 1500)
  }
  await r.shot(page, 't4-plan')

  // 5. Records: what it read of each file, and each file's pane as a person opens it.
  const rows = await recordsRows(page)
  record.records = rows
  await r.shot(page, 't4-records')
  const row = (name) => rows.find((x) => x.name === name)
  const energy = row('NC0656-annual-records.xlsx › Energy.csv')
  r.check('the Energy tab: 4 lines read, one per stream the record states (EC, ED, EF, E2)', energy?.n === 4, { screen: energy?.file ?? 'no row', hand: 4 })
  const prod = row('NC0656-annual-records.xlsx › Production.csv')
  r.check('the Production tab: 1 line read (Saw blades)', prod?.n === 1, { screen: prod?.file ?? 'no row', hand: 1 })
  const recs = row('NC0656-recommendations.xlsx')
  r.check('the recommendations: 4 lines read, one per RECC row', recs?.n === 4, { screen: recs?.file ?? 'no row', hand: 4 })
  for (const x of rows) {
    try { record.panes[x.name] = await statement(page, x.name, null) } catch (e) { record.panes[x.name] = `the pane did not open: ${String(e?.message ?? e).slice(0, 200)}` }
  }
  // The workbook's pane says how it was read (its Records row words it as a count of values).
  const bookPane = record.panes['NC0656-annual-records.xlsx'] ?? ''
  r.check('the year\'s records are read as their two tabs, Energy and Production', /Read as 2 records, one a tab: Energy, Production/.test(bookPane), { screen: bookPane.slice(0, 160) || 'no pane', detail: `Records row: ${rows.find((x) => x.name === 'NC0656-annual-records.xlsx')?.file ?? 'none'}` })
  // Every data row of each file is read (the counts above); the record's note rows and its "ITAC cells" column carry no
  // figure. Records' own words for each file are written down in t4-record.md.

  // 6. Site: each stream's use and cost as the record states it, and its carbon at the cited factors.
  await go(page, '/w/site'); await settle(page, 2000)
  const site = await screenText(page)
  record.screens['/w/site'] = words(site)
  await r.shot(page, 't4-site')
  for (const e of HAND.energy) {
    if (e.qty) {
      const q = finds(site, e.qty, e.unit)
      r.check(`Site: ${e.what}, ${whole(e.qty)} ${e.unit} as the record states it`, !!q.hit, { screen: q.near ?? `figures in ${e.unit}: ${q.all.join(', ') || 'none'}`, hand: `${whole(e.qty)} ${e.unit}` })
    }
    const c = finds(site, e.usd, '$')
    r.check(`Site: ${e.what}, $${whole(e.usd)} as the record states it`, !!c.hit, { screen: c.near ?? `money shown: ${c.all.slice(0, 12).join(', ') || 'none'}`, hand: `$${whole(e.usd)}` })
  }
  const sk = findsCarbon(site, HAND.kg.site)
  const why = (t) => [...new Set(words(t).match(/no \w+ factor in force on [\d-]+ for \w+/g) ?? [])].join('; ') || undefined
  r.check('Site: the year\'s carbon at eGRID SRVC and the EPA gas factor', !!sk.hit, { screen: sk.near ?? `carbon shown: ${sk.all.join(', ') || 'none'}`, hand: `${HAND.kg.site} kg`, detail: sk.hit ? undefined : why(site) })

  await go(page, '/w/site/carbon'); await settle(page, 2000)
  const carbon = await screenText(page)
  record.screens['/w/site/carbon'] = words(carbon)
  await r.shot(page, 't4-carbon')
  for (const [what, kg] of [['scope 2, electricity (location-based, eGRID SRVC)', HAND.kg.electricity], ['scope 1, natural gas', HAND.kg.gas], ['the year in all', HAND.kg.site]]) {
    const f = findsCarbon(carbon, kg)
    r.check(`Carbon: ${what}`, !!f.hit, { screen: f.near ?? `carbon shown: ${f.all.join(', ') || 'none'}`, hand: `${kg} kg`, detail: f.hit ? undefined : why(carbon) })
  }

  // 7. The product: the whole site over the record's 12,000,000 pieces.
  const list = (await ok(page, 'GET', '/products')).products
  const saw = list.find((p) => p.name === HAND.product.name)
  r.check('Products holds one product, Saw blades', list.length === 1 && !!saw, { screen: list.map((p) => p.name).join(', ') || 'none', hand: 'Saw blades' })
  if (saw) {
    const h = await productHeader(page, saw.id)
    const text = await screenText(page)
    record.screens[`/w/products/${saw.id}`] = words(text)
    await r.shot(page, 't4-product')
    r.check('Saw blades: cost a piece, the year\'s energy cost over 12,000,000 pieces', sameAtShown(h.cost, HAND.product.usdEach), { screen: h.cost ?? h.said.join(' | '), hand: HAND.product.usdEach })
    r.check('Saw blades: kg CO2e a piece, the site\'s year over 12,000,000 pieces', sameAtShown(h.kg, HAND.product.kgEach), { screen: h.kg ?? h.said.join(' | '), hand: HAND.product.kgEach })
    r.check('Saw blades: the unit is pieces (ITAC code 1), never the bare code', /\bpieces?\b/.test(text) && !/\bunit code 1\b/i.test(text), { screen: words(text).match(/.{0,60}\bpieces?\b.{0,40}/)?.[0] ?? 'no "pieces" on the page' })
  }

  // 8. Plan: each cut with ITAC's own cost and $ saved, and its kg at the site's factor.
  await go(page, '/w/plan'); await settle(page, 2000)
  const plan = await screenText(page)
  record.screens['/w/plan'] = words(plan)
  await r.shot(page, 't4-plan-cuts')
  const cuts = (await tablesWith(page, 'Cost $', 'Saves $ a year', 't CO2e a year'))[0] ?? []
  const num = (x) => String(x ?? '').replace(/,/g, '').trim()
  for (const c of HAND.cuts) {
    const saved = c.saved.reduce((a, b) => a.plus(b), new Decimal(0)).toString()
    const tr = cuts.find((x) => num(cell(x, 'Cost $')) === c.cost)
    const shown = tr ? `cost ${cell(tr, 'Cost $')}, saves ${cell(tr, 'Saves $ a year')}, ${cell(tr, 't CO2e a year')} t, "${words(cell(tr, 'Cut'))}"` : `no row costing ${whole(c.cost)} (costs shown: ${cuts.map((x) => cell(x, 'Cost $')).join(', ') || 'none'})`
    r.check(`Plan, cut ${c.n}: ITAC's cost $${whole(c.cost)}`, !!tr, { screen: shown, hand: whole(c.cost) })
    if (!tr) continue
    r.check(`Plan, cut ${c.n}: $ saved a year, ${c.saved.map((x) => `$${whole(x)}`).join(' + ')}`, sameAtShown(num(cell(tr, 'Saves $ a year')), saved), { screen: cell(tr, 'Saves $ a year'), hand: saved })
    r.check(`Plan, cut ${c.n}: t CO2e saved a year at the site's factor${c.kg === '0' ? ' (demand saves none)' : ''}`, sameAtShown(num(cell(tr, 't CO2e a year')), new Decimal(c.kg).div(1000).toString()), { screen: cell(tr, 't CO2e a year'), hand: new Decimal(c.kg).div(1000).toString() })
    r.check(`Plan, cut ${c.n}: named in words, never a raw ITAC code`, !/^\d\.\d{4}\b|\b(ITAC|ARC) (code|recommendation) \d\.\d{4}\b/.test(words(cell(tr, 'Cut'))), { screen: words(cell(tr, 'Cut')) })
  }
  // The same year, as Plan states it for each cut: the site's year and the forecast's, before the cut. Since 3efaff1 they
  // sit in the table behind "What each cut does to Site, Forecast and products" (a Why? fold settle() opens), its rows
  // in the cuts' order.
  const effects = (await tablesWith(page, 'Cut', 'Site, its year (t)', 'Forecast, its year (t)'))[0] ?? []
  const at = cuts.findIndex((x) => num(cell(x, 'Cost $')) === HAND.cuts[0].cost)
  const first = at >= 0 ? effects[at] : null
  for (const col of ['Site, its year (t)', 'Forecast, its year (t)']) {
    const shown = first ? cell(first, col) : null
    const before = shown == null ? null : num(String(shown).split(' to ')[0])
    r.check(`Plan: ${col.replace(' (t)', '')} before the cut is the site's year`, !!before && /^-?[0-9.]+$/.test(before) && sameAtShown(before, new Decimal(HAND.kg.site).div(1000).toString()), { screen: shown ?? `no "${col}" for cut #1 (${effects.length} rows behind the fold)`, hand: new Decimal(HAND.kg.site).div(1000).toString() })
  }

  // 9. Forecast and Reports: written down as they read (the record gives a fiscal year and no dates).
  for (const s of ['/w/forecast', '/w/forecast/by-month', '/w/reports']) {
    await go(page, s); await settle(page, 2000)
    record.screens[s] = words(await screenText(page))
    await r.shot(page, `t4-${s.replace(/\//g, '-')}`)
  }
  const months = record.screens['/w/forecast/by-month'] ?? ''
  r.check('Forecast by month does not spread the fiscal year over months the record does not have, or says so', !/\b(January|February|March)\b.*\b2021\b/.test(months) || /no dates|fiscal year|not by month/i.test(months), { screen: months.slice(0, 220) })

  // 10. Written down: what it read of each file and what it said.
  const out = [
    '# T4, the fresh plant: ITAC NC0656 (saw blades, NC, FY2021)',
    '',
    `Run ${record.started}. Files: ${FILES.map((f) => path.basename(f)).join(', ')} (from ${DIR}).`,
    '',
    '## What was done, by clicks',
    ...record.steps.map((s) => `- ${s}`),
    '',
    '## What Records read',
    '',
    '| File | Kind | Read | State |',
    '|---|---|---|---|',
    ...record.records.map((x) => `| ${x.name} | ${x.kind ?? ''} | ${x.none ?? `${x.n} ${x.n === 1 ? 'line' : 'lines'}`} | ${x.state} |`),
    '',
    '## What each file\'s pane said',
    ...Object.entries(record.panes).flatMap(([k, v]) => ['', `**${k}**`, '', String(v)]),
    '',
    '## What each screen said',
    ...Object.entries(record.screens).flatMap(([k, v]) => ['', `**${k}**`, '', String(v).slice(0, 4000)]),
    '',
  ].join('\n')
  fs.writeFileSync(path.join(r.outDir, 't4-record.md'), out)
  r.log(`written down: ${path.join(r.outDir, 't4-record.md')}`)
}
