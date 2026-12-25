/**
 * Home (HOME-1): "Your finances and your carbon in one place", for the first user, a plant a customer has asked for
 * carbon. For the reporting year (the period bar's, PER-1): what the site spent and emitted, the products that matter
 * most with their process one click away, and what is missing. Every figure is Site's or the pack's (the same answer,
 * the same trace), never a copy worked out here.
 */
import { billsNow, lateNow } from '@/lib/forecast/view'
import Decimal from 'decimal.js'
import { productCheck } from '@/lib/checks/verdict'
import { siteAnswer } from '@/lib/workspace/site'
import { productAnswer, wholeOf } from '@/lib/workspace/products'
import { fileStage } from '@/lib/workspace/files'
import type { Workspace } from '@/lib/workspace/types'
import type { YearTrace } from '@/lib/reports/trace'
import { packAnswer } from '@/lib/reports/pack'
import { unitWords } from '@/lib/intake/rules'
import { BOOKS_GROUP_WORDS, costOpen, type BooksGroup } from '@/lib/workspace/books-year'

const D = (x: Decimal.Value) => new Decimal(x)
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export interface HomeMissing { what: string; why: string; where: string; place: string }

/**
 * Where an empty company starts (fault 2, doc 14 R0): each step says when it is done and what was saved, read from the
 * records, so a saved grid region is never asked for again. The bills step is done once a bill is counted for a year.
 */
export function startSteps(ws: Workspace): Array<{ step: string; where: string; place: string; done: string | null }> {
  const bills = ws.site.periodBills?.length ?? 0
  const region = ws.facility?.region ?? ws.site.region ?? null
  const made = ws.site.made ?? []
  return [
    { step: "Drop the site's utility bills on Records: a log of bills, each bill, or a year's energy file", where: '/w/records', place: 'Records',
      done: bills ? `${plural(bills, 'bill')} counted` : null },
    { step: 'Say where the site is, for its grid region', where: '/w/site', place: 'Site',
      done: region ? `the site is in grid region ${region}` : null },
    { step: 'Drop a production log, to give each product its share of the energy', where: '/w/records', place: 'Records',
      done: made.length ? `production read for ${plural(new Set(made.map((m) => m.name)).size, 'product')}` : null },
  ]
}

/**
 * F1: the year's spend from the plant's accounts, when a spend-by-account file is read and its year is the reporting
 * year: the cost of making (every cost line less those placed outside) by group, sales apart, and the accounts' energy
 * lines checked against the utility bills (the same money, read twice).
 */
export function booksSpend(ws: Workspace, year: number, billsEnergy: Decimal | null) {
  const b = ws.site.booksYear
  if (!b || b.year !== year || b.making == null || !D(b.making).gt(0)) return null
  // A ledger keeps income as a credit, below zero: what was sold is said without the sign.
  const sales = b.sales == null ? null : D(b.sales).abs().toFixed(2)
  const groups = (Object.keys(BOOKS_GROUP_WORDS) as BooksGroup[]).filter((g) => !D(b.groups[g]).isZero()).map((g) => ({ group: g, what: BOOKS_GROUP_WORDS[g], amount: b.groups[g] }))
  const diff = billsEnergy == null ? null : D(b.groups.energy).minus(billsEnergy)
  // F7, the parts check (the bills check's rule: the gap is shown, never spread): the accounts' materials and bought-in
  // work against what the products' priced parts come to in the year (per one made x units made).
  const parts = partsInYear(ws)
  const partsCheck = D(b.groups.materials).gt(0) ? {
    books: b.groups.materials, products: parts.total.toFixed(2), gap: D(b.groups.materials).minus(parts.total).toFixed(2),
    unpriced: parts.unpriced,
    said: `the products' priced parts come to ${usdText(parts.total)} in the year (${parts.lines.join('; ') || 'none priced'})`
      + `; ${usdText(D(b.groups.materials).minus(parts.total).abs())} of the accounts' materials and bought-in work is ${D(b.groups.materials).gte(parts.total) ? 'not in any product here (other products, stock, scrap, or prices that differ): it is shown, not spread' : 'less than the products\' parts: check the parts\' prices'}`
      + (parts.unpriced.length ? `; with no price yet: ${parts.unpriced.join(', ')}` : ''),
  } : null
  return {
    partsCheck,
    making: b.making, waiting: b.waiting?.accounts ?? 0, sales, groups, files: b.files, simulated: b.simulated,
    outside: D(b.outside.amount).gt(0) ? { amount: b.outside.amount, names: b.outside.names } : null,
    energyCheck: billsEnergy == null ? null
      : diff!.isZero() ? `the accounts' energy lines match the utility bills (${usdText(billsEnergy)})`
        : `the accounts' energy lines (${usdText(b.groups.energy)}) differ from the utility bills (${usdText(billsEnergy)}) by ${usdText(diff!.abs())}`,
    said: `from ${b.files.join(', ')}${b.simulated ? ' (simulated)' : ''}, as placed on the Plant map: ${groups.map((g) => `${g.what} ${usdText(g.amount)}`).join(', ')}`
      + `${D(b.outside.amount).gt(0) ? `; ${b.outside.names.join(' and ').toLowerCase()} (${usdText(b.outside.amount)}) placed outside, not a cost of making` : ''}`
      + `${sales ? `; sales ${usdText(sales)}` : ''}`,
  }
}
/** F7: what the products' priced parts (materials, parts, packaging, consumables) come to in the year, and which have no price. */
function partsInYear(ws: Workspace) {
  const PARTS = ['material', 'part', 'packaging', 'consumable']
  let total = D(0)
  const lines: string[] = []
  const unpriced = new Set<string>()
  for (const p of ws.products) {
    const w = wholeOf(ws, p)
    let a
    try { a = productAnswer(p).saved } catch { continue }
    const per = PARTS.reduce((x, c) => x.plus(a.costByCategory?.[c] ?? 0), D(0))
    for (const i of [...a.operations.flatMap((o) => o.inputs), ...a.unallocated]) {
      if (i.cost == null && PARTS.includes(String((latestItem(p, i.itemId))?.category ?? ''))) unpriced.add(i.label)
    }
    if (w?.units == null || per.isZero()) continue
    const year = per.times(w.units)
    total = total.plus(year)
    lines.push(`${p.name} ${usdText(per)} a piece x ${Number(w.units).toLocaleString('en-US')}`)
  }
  return { total, lines, unpriced: [...unpriced] }
}
const latestItem = (p: Workspace['products'][number], itemId: string) => p.versions[p.versions.length - 1]?.model.items[itemId]

const usdText = (x: Decimal.Value) => `$${D(x).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`

export function homeAnswer(ws: Workspace, trace: YearTrace | null) {
  const question = 'Cost and carbon, one place'
  const waiting = ws.files.filter((f) => fileStage(ws, f).stage === 'needs you')
  const waitingLine: HomeMissing[] = waiting.length
    ? [{ what: `${plural(waiting.length, 'file')} wait${waiting.length === 1 ? 's' : ''} for you`, why: waiting.slice(0, 3).map((f) => f.name).join(', ') + (waiting.length > 3 ? ', ...' : ''), where: '/w/records', place: 'Records' }]
    : []
  // T9: accounts of a whole ledger that wait to be placed, or none known to be a cost.
  const openLine = (year: number | null): HomeMissing[] => {
    const o = ws.site.booksYear && ws.site.booksYear.year === year ? costOpen(ws.site.booksYear) : null
    return o ? [{ what: o.what, why: `${o.headline ? `${o.headline}. ` : ''}${o.said}`, ...(o.where === 'map' ? { where: '/w/site/plant', place: 'Plant map' } : { where: '/w/records', place: 'Records' }) }] : []
  }
  const site = siteAnswer(ws)
  if (!site || !trace) {
    return {
      question, year: ws.period?.chosen ?? ws.period?.year ?? null, empty: true as const,
      start: startSteps(ws),
      missing: [...openLine(ws.period?.year ?? null), ...waitingLine],
    }
  }
  const year = trace.year
  const held = new Set(site.withheld)
  // Spend: the energy bills (Site's year, rounded once) and the purchase bills on no meter.
  const energy = D(site.cost.energy)
  const purchases = D(trace.purchases.total)
  const spend = {
    energy: held.has('spend') ? null : energy.toFixed(2),
    energySaid: `${plural(site.facilities.reduce((a, f) => a + f.bills, 0) || ws.site.periodBills?.length || 0, 'utility bill')}, their days in ${year}`,
    purchases: trace.purchases.bills ? purchases.toFixed(2) : null,
    purchasesSaid: trace.purchases.bills ? `${plural(trace.purchases.bills, 'purchase bill')} of ${year}` : `no purchase bills for ${year} in the records`,
    total: held.has('spend') ? null : energy.plus(purchases).toFixed(2),
    withheld: held.has('spend') ? site.check.findings.filter((f) => f.withholds?.includes('spend')).map((f) => f.said).join(' ') : null,
    // F1: with the plant's accounts read and placed, what making cost it in the year, by where each line was placed.
    books: booksSpend(ws, year, held.has('spend') ? null : energy),
  }
  if (spend.books && !held.has('spend')) spend.total = spend.books.making
  // Emissions: the pack's figures (scope 1 and 2 traced to rows; scope 3 counted by category or left out).
  const pack = packAnswer(ws, trace)
  const figures = pack.scopes ?? []
  const one = figures.find((f) => f.id === 'scope1'), two = figures.find((f) => f.id === 'scope2Location')
  const s3 = pack.scope3Summary ?? null
  const counted = [one, two].filter((f) => f?.counted)
  // The exact kg added, rounded once at display (the rule on every screen).
  const total = counted.reduce((a, f) => a.plus(f!.kg!), D(0)).plus(s3?.kg ?? 0).div(1000)
  const emissions = {
    scope1: { t: one?.t ?? null, note: one?.note ?? null },
    scope2: { t: two?.t ?? null, note: two?.note ?? null },
    scope3: { t: s3?.t ?? null, note: s3?.said ?? null },
    total: counted.length || s3?.t ? total.toFixed(3) : null,
    totalSaid: [one?.counted ? 'scope 1' : null, two?.counted ? 'scope 2 (location-based)' : null, s3?.t ? 'scope 3 as counted' : null].filter(Boolean).join(', '),
  }
  // The products that matter most: the most carbon made in the year (kg per unit x units made), else the most per unit.
  // A product made at the site: its units and their unit from the site's shares run (Stage 4), its share whole when the
  // records give no unit (never divided).
  const run = new Map(((site.reconciliation?.lines ?? []) as Array<{ product: string; units: string; unit: string | null; unitWords: string | null; kg: string }>).map((l) => [l.product, l]))
  const products = ws.products.map((p) => {
    const made = run.get(p.name)
    try {
      const a = productAnswer(p).saved
      const g = productCheck(ws, p, a)
      const kg = g.shows.carbon ? a.kg : null, cost = g.shows.cost ? a.cost : null
      const units = p.unitsPerYear ?? made?.units ?? null
      const unit = made ? (made.unitWords ?? 'unit not given') : unitWords(a.unit)
      const yearKg = kg != null && units ? D(kg).times(units) : made ? D(made.kg) : null
      // Carried whole (no unit in the records): the per-unit check has nothing to say about the year's figure shown here.
      const whole = p.siteShare?.why && kg == null && cost == null
      const said = whole ? `No figure per unit: ${p.siteShare!.why}. The year's figure is its whole share of the site.` : g.said
      return { id: p.id, name: p.name, unit, kg, cost, units, yearKg: yearKg?.toFixed() ?? null, yearT: yearKg ? yearKg.div(1000).toFixed(3) : null, verdict: whole ? ('warns' as const) : g.verdict, said }
    } catch (e) {
      return { id: p.id, name: p.name, unit: null, kg: null, cost: null, units: null, yearKg: null, yearT: null, verdict: 'fails' as const, said: (e as Error).message }
    }
  })
  const byYear = products.some((p) => p.yearKg != null)
  products.sort((a, b) => (byYear ? D(b.yearKg ?? -1).comparedTo(a.yearKg ?? -1) : D(b.kg ?? -1).comparedTo(a.kg ?? -1)) || a.name.localeCompare(b.name))
  // Site's coverage names sales and production apart (fault 4, doc 14 R0), so Home shows its gaps as they are.
  const gap = (what: string, why: string): [string, string] => [what, why]
  // What is missing: the site's coverage gaps and the checks that warn or fail, then the files that wait.
  const late = lateNow(ws)
  const missing: HomeMissing[] = [
    ...(late ? [{ ...late, where: '/w/records', place: 'Records' }] : []),
    ...openLine(year),
    ...site.check.findings.filter((f) => f.verdict !== 'passes').map((f) => ({ what: f.short, why: f.said, where: '/w/site', place: 'Site' })),
    ...site.coverage.filter((c) => c.status !== 'yes' && !/day by day/.test(c.what)).map((c) => ({ c, g: gap(c.what, [c.from, c.blocks].filter(Boolean).join(': ')) })).map(({ c, g: [what, why] }) => ({ what, why, ...((c as { where?: string }).where === 'map'
      // R6.14 item 3: waste the manifests ship that no step carries waits on the Plant map, where a person places it.
      ? { where: '/w/site/plant', place: 'Plant map' }
      : { where: /Carbon of/.test(what) ? '/w/site' : '/w/records', place: /Carbon of/.test(what) ? 'Site' : 'Records' }) })),
    ...(s3 && s3.leftOut ? [{ what: `Scope 3: ${s3.leftOut} of 15 categories left out`, why: 'each with its reason in the retailer and CDP pack', where: '/w/reports', place: 'Reports' }] : []),
    ...waitingLine,
  ]
  return {
    question, year, empty: false as const,
    site: ws.facility?.name ?? site.plant.id,
    spend, emissions, bills: billsNow(ws),
    products: {
      rows: products.slice(0, 5),
      more: Math.max(0, products.length - 5),
      said: !products.length
        ? 'no products yet: drop a production log or a recipe on Records'
        : byYear ? `ranked by carbon made in ${year}: kg CO2e per unit times units made, or the product's whole share of the site when the records give no unit` : 'ranked by carbon per unit (units made are not in the records yet)',
    },
    pack: { ready: pack.ready, verdict: pack.verdict ?? null },
    missing,
  }
}
