/**
 * The Site ledger (doc 14, the version approved 2026-12-10, item 1, its ledger half): where every dollar of the year's
 * cost of making lands. The base is the plant's profit and loss for the year (every cost line less those a person placed
 * outside making), or, with no profit and loss read, the year's bills. Each dollar lands in one of four:
 *   - the products, by product, through the steps' places and pools: the hours each product's steps use at a place's
 *     capacity rate, what its steps carry of the bills, and its share of the site's rest;
 *   - unused capacity: the part of a place's pool its steps leave unused (decision A1: charged to no product);
 *   - materials: the lines placed in the parts;
 *   - not placed yet, each part named with why.
 * A dollar the ledger cannot name is a line of its own ("no line yet"), never hidden; the ledger ties when there is none.
 * Every figure is in cents as the map and the share run keep it; a split by product is apportioned (largest remainder),
 * so the products add up to their total exactly.
 *
 * Pure: the database half (each place's pool, capacity and rate, the hours and carried bills by product, the payroll
 * and asset files) is lib/workspace/ledger-flows.ts, through the books hooks.
 */
import Decimal from 'decimal.js'
import type { BooksYear } from './books-year'
import { apportion, REST_KEY_WORDS, type SharesRun } from './shares'
import type { Workspace } from './types'

const D = (x: Decimal.Value) => new Decimal(x)
const sum = (xs: Decimal[]) => xs.reduce((a, x) => a.plus(x), D(0))
export const usd = (x: Decimal.Value) => {
  const d = D(x)
  return `${d.isNegative() ? '-' : ''}$${d.abs().toNumber().toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
const pct = (part: Decimal, whole: Decimal) => (whole.isZero() ? null : part.div(whole).times(100).toFixed(1))
const hoursWords = (x: Decimal.Value) => D(x).toNumber().toLocaleString('en-US', { maximumFractionDigits: 1 })
const andList = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)

/** A line of a file a profit and loss splits in (a payroll or asset file), with where a person placed it. */
export interface LedgerOtherLine { ref: string; name: string; amount: string; placed: string | null; placeId: string | null; place: string | null }
export interface LedgerOtherFile { name: string; kind: string; simulated: boolean; lines: LedgerOtherLine[] }
/** A place with a pool or a capacity: the map's figures (lib/plant/pools capacityFigure), and the hours by product. */
export interface LedgerPlace {
  placeId: string
  place: string
  pool: string
  hours: string | null
  /** 'pool': its hourly rate is its pool over its practical capacity; 'typed': a typed hourly rate is in force; 'none'. */
  rate: 'pool' | 'typed' | 'none'
  rateValue: string | null
  usedHours: string | null
  usedCost: string | null
  unusedHours: string | null
  unusedCost: string | null
  /** Each product's hours at the pool's rate in the year (its steps and setups, times units made), exact. */
  byProduct: Array<{ product: string; hours: string }>
}
export interface LedgerFlows {
  year: number | null
  others: LedgerOtherFile[]
  places: LedgerPlace[]
  /** Per share run (its place), each product's part of what the steps carry of the bills, exact (the weights). */
  carried: Array<{ place: number; byProduct: Array<{ product: string; cost: string }> }>
  /** What the products carry in the year at hourly rates typed on the map: no line of the accounts holds it. */
  typedRates: string
}

/** What the Site screen's reconciliation gives (lib/workspace/site.ts reconcile), as far as the ledger reads it. */
export interface LedgerBills { records: string; lines: Array<{ product: string; total: string }> }

export type Landing = 'products' | 'unused' | 'materials' | 'notPlaced'
export const LANDING_WORDS: Record<Landing, string> = { products: 'In the products', unused: 'Unused capacity', materials: 'Materials', notPlaced: 'Not placed yet' }

export interface LedgerProduct {
  product: string
  /** A made part with its own run line (inside a product), not a product of its own. */
  part: boolean
  units: string | null
  unit: string | null
  places: Array<{ place: string; hours: string; amount: string }>
  carried: string
  share: string
  total: string
  perUnit: string | null
}
export interface LedgerLine { file: string; ref: string; name: string; amount: string; goesTo: string; landsIn: string; inMaking: boolean }
export interface LedgerPot { pot: string; in: string; products: string; unused: string; notPlaced: string; how: string }
export interface Ledger {
  year: number
  base: { from: 'accounts' | 'bills'; amount: string; files: string[]; simulated: boolean; sales: string | null; outside: string; said: string }
  headline: string
  landings: Array<{ key: Landing; label: string; amount: string; share: string | null }>
  /** Every dollar has a named line: nothing is left that the ledger cannot say where it went. */
  tied: boolean
  said: string
  products: { amount: string; rows: LedgerProduct[]; typedRates: string | null }
  unused: { amount: string; places: Array<{ place: string; pool: string; hours: string | null; usedHours: string | null; usedShare: string | null; amount: string }> }
  /** The one computed insight on unused capacity (null when there is none). */
  insight: string | null
  materials: { amount: string; lines: Array<{ file: string; name: string; amount: string }>; said: string }
  notPlaced: { amount: string; lines: Array<{ what: string; amount: string; why: string; named: boolean }> }
  /** Each line of the year's files and where its dollars go and land. */
  lines: LedgerLine[]
  /** The places and pools the dollars pass through, each with where its dollars land. */
  pots: LedgerPot[]
}

const key = (s: string) => s.trim().toLowerCase()
/** A line as the person knows it: its account number and name, the name alone where the ref repeats it (Odoo's journal). */
const lineName = (ref: string | null | undefined, name: string) => (ref && key(ref) !== key(name) ? `${ref} ${name}` : name)

/**
 * The ledger for the site's year. books: the year's profit and loss as placed (null: the ledger follows the bills);
 * bills: the reconciliation's records and, with no share run, its lines (null: no bills are read, a company with its
 * profit and loss alone, as Odoo's journal); flows: the map's figures for the year.
 */
export function siteLedger(ws: Workspace, books: BooksYear | null, bills: LedgerBills | null, flows: LedgerFlows | null): Ledger | null {
  if (!flows || (!books && !bills)) return null
  const year = books?.year ?? ws.site.year ?? flows.year
  if (year == null) return null
  const shares: SharesRun[] = (ws.site.shares ?? []).filter((r) => r.year === year)
  const B = D(bills?.records ?? 0)
  const others = flows.others
  const otherLines = others.flatMap((f) => f.lines.map((l) => ({ ...l, file: f.name })))
  const placeById = new Map(flows.places.map((p) => [p.placeId, p]))

  const notPlaced: Ledger['notPlaced']['lines'] = []
  const miss = (what: string, amount: Decimal, why: string, named = true) => { if (!amount.isZero()) notPlaced.push({ what, amount: amount.toFixed(2), why, named }) }

  // The base, and the lines that make it up.
  const plLines = (books?.lines ?? []).map((l) => ({ ...l, file: books!.files.join(', ') }))
  const making = (l: { group: string }) => l.group !== 'sales' && l.group !== 'outside'
  const base = books ? D(books.making) : B.plus(sum(otherLines.filter((l) => l.placed !== 'outside').map((l) => D(l.amount))))
  // Every line that feeds a pot: the profit and loss's own and its other files' (a file split is where they come from).
  type Fed = { file: string; ref: string; name: string; amount: Decimal; placed: string | null; placeId: string | null; place: string | null; other: boolean }
  const fed: Fed[] = [
    ...plLines.filter(making).map((l) => ({ file: l.file, ref: l.ref ?? '', name: l.name, amount: D(l.amount), placed: l.placed ?? null, placeId: l.placeId ?? null, place: l.place ?? null, other: false })),
    ...otherLines.map((l) => ({ file: l.file, ref: l.ref, name: l.name, amount: D(l.amount), placed: l.placed, placeId: l.placeId, place: l.place, other: true })),
  ]
  const fedSum = (placed: string, also?: (l: Fed) => boolean) => sum(fed.filter((l) => l.placed === placed && (!also || also(l))).map((l) => l.amount))

  // 1. Materials: the lines placed in the parts.
  const materials = fed.filter((l) => l.placed === 'parts')
  const materialsAmount = sum(materials.map((l) => l.amount))

  // 2. The places' pools: what their steps use at the pool's rate reaches the products; the rest is unused capacity.
  const products = new Map<string, { places: Map<string, { hours: Decimal; amount: Decimal }>; carried: Decimal; share: Decimal }>()
  const row = (name: string) => products.get(key(name)) ?? products.set(key(name), { places: new Map(), carried: D(0), share: D(0) }).get(key(name))!
  const names = new Map<string, string>()
  const named = (n: string) => { if (!names.has(key(n))) names.set(key(n), n); return n }
  const pots: LedgerPot[] = []
  const unusedPlaces: Ledger['unused']['places'] = []
  let toProducts = D(0), unused = D(0)
  const placeIds = new Set([...fed.filter((l) => l.placed === 'place' && l.placeId).map((l) => l.placeId!), ...flows.places.filter((p) => !D(p.pool).isZero()).map((p) => p.placeId)])
  for (const id of placeIds) {
    const p = placeById.get(id)
    const name = p?.place ?? fed.find((l) => l.placeId === id)?.place ?? 'a place'
    const into = fedSum('place', (l) => l.placeId === id)
    const pool = D(p?.pool ?? 0)
    if (!p || p.rate !== 'pool' || p.usedCost == null || p.unusedCost == null) {
      miss(`${name}'s pool`, into, !p || p.rate === 'none'
        ? 'it has no practical capacity yet, so its pool has no rate and reaches no product (set the capacity on the Plant map)'
        : 'a typed hourly rate is in force there, so its pool reaches no product')
      pots.push({ pot: `${name}'s pool`, in: into.toFixed(2), products: '0.00', unused: '0.00', notPlaced: into.toFixed(2), how: p?.rate === 'typed' ? 'a typed rate is in force: the pool is not used' : 'no practical capacity: no rate' })
      continue
    }
    const used = D(p.usedCost), left = D(p.unusedCost)
    toProducts = toProducts.plus(used); unused = unused.plus(left)
    const weights = p.byProduct.map((b) => D(b.hours))
    const parts = apportion(used, weights, 2)
    p.byProduct.forEach((b, i) => {
      const r = row(named(b.product))
      const was = r.places.get(name) ?? { hours: D(0), amount: D(0) }
      r.places.set(name, { hours: was.hours.plus(b.hours), amount: was.amount.plus(parts[i]) })
    })
    if (!weights.length || sum(weights).lte(0)) {
      // Hours used with no product named (should not happen): kept as one line so the products still add up.
      if (!used.isZero()) { const r = row(named('The steps (not split by product)')); r.places.set(name, { hours: D(p.usedHours ?? 0), amount: used }) }
    }
    const gap = into.minus(pool)
    if (!gap.isZero()) miss(`${name}'s pool`, gap, `${year}'s lines placed there come to ${usd(into)} and its pool holds ${usd(pool)}: the pool holds lines of other years, or lines placed since`)
    unusedPlaces.push({ place: name, pool: pool.toFixed(2), hours: p.hours, usedHours: p.usedHours, usedShare: p.hours && D(p.hours).gt(0) ? pct(D(p.usedHours ?? 0), D(p.hours)) : null, amount: left.toFixed(2) })
    pots.push({ pot: `${name}'s pool`, in: into.toFixed(2), products: used.toFixed(2), unused: left.toFixed(2), notPlaced: gap.toFixed(2), how: `${hoursWords(p.usedHours ?? 0)} of ${hoursWords(p.hours ?? 0)} practical hours used, at $${p.rateValue}/h (its pool over its practical hours)` })
  }

  // 3. The bills: what the steps carry reaches the products; the rest joins the site's rest, shared by its key.
  const E = fedSum('bills')
  if (books && !bills) {
    miss("The profit and loss's energy placed in the bills", E, `no bills for ${year} are read, so nothing carries these lines to the products: drop the site's bills on Records`)
  } else if (books) {
    miss("The profit and loss's energy against the bills", E.minus(B), `the products carry the site's bills for ${year} (${usd(B)}), and the profit and loss's lines placed in the bills come to ${usd(E)}${E.lt(B) ? ': place its energy lines in the bills on the Plant map (Pools)' : ''}`)
  }
  const spendPlaced = fedSum('rest')
  if (shares.length) {
    const carried = sum(shares.map((r) => D(r.carriedCost ?? 0)))
    const spendRun = sum(shares.map((r) => D(r.spendCost ?? 0)))
    for (const r of shares) {
      const c = D(r.carriedCost ?? 0)
      const weights = flows.carried.find((x) => x.place === r.place)?.byProduct ?? []
      const parts = apportion(c, weights.map((w) => D(w.cost)), 2)
      if (weights.length && sum(weights.map((w) => D(w.cost))).gt(0)) weights.forEach((w, i) => { row(named(w.product)).carried = row(w.product).carried.plus(parts[i]) })
      else if (!c.isZero()) row(named("The steps' energy (not split by product)")).carried = row("The steps' energy (not split by product)").carried.plus(c)
      for (const l of r.lines) {
        if (l.name == null) { miss(`The rest of ${r.placeName}`, D(l.cost), l.reason ?? 'not shared to a product'); continue }
        row(named(l.name)).share = row(l.name).share.plus(l.cost)
      }
    }
    const sharedNamed = sum(shares.flatMap((r) => r.lines.filter((l) => l.name != null).map((l) => D(l.cost))))
    const sharedLeft = sum(shares.flatMap((r) => r.lines.filter((l) => l.name == null).map((l) => D(l.cost))))
    toProducts = toProducts.plus(carried).plus(sharedNamed)
    miss("The site's rest", spendPlaced.minus(spendRun), `${usd(spendPlaced)} of spend is placed at the site's rest for ${year}, and the last share run shared ${usd(spendRun)}: it is shared again after the next change on the Plant map`)
    const keyOf = shares.find((r) => r.keys)?.keys?.cost.kind
    const keyWords = keyOf ? REST_KEY_WORDS[keyOf] : 'units made'
    if (bills || !carried.isZero()) pots.push({ pot: 'The bills: what the steps carry', in: carried.toFixed(2), products: carried.toFixed(2), unused: '0.00', notPlaced: '0.00', how: "each step's energy at its place on the Plant map, at the Library's price" })
    pots.push({
      pot: "The site's rest", in: B.minus(carried).plus(spendRun).toFixed(2), products: sharedNamed.toFixed(2), unused: '0.00', notPlaced: sharedLeft.toFixed(2),
      how: bills ? `the bills the steps do not carry (${usd(B.minus(carried))}) and the spend placed there (${usd(spendRun)}), shared by ${keyWords}` : `the spend placed there (${usd(spendRun)}), shared by ${keyWords}`,
    })
  } else {
    // No share run (nothing made in the year in the records): the products carry the bills by their cost a unit times
    // units a year, as the Site's reconciliation works it; the spend at the site's rest has nothing to be shared by.
    const billLines = bills?.lines ?? []
    const carried = sum(billLines.map((l) => D(l.total)))
    for (const l of billLines) row(named(l.product)).carried = row(l.product).carried.plus(l.total)
    toProducts = toProducts.plus(carried)
    miss('Bills no product carries', B.minus(carried), `the products' cost a unit times units a year come to ${usd(carried)} of the bills' ${usd(B)}`)
    miss("The site's rest", spendPlaced, `nothing made in ${year} is in the records, so the spend placed at the site's rest has nothing to be shared by`)
    if (bills) pots.push({ pot: 'The bills', in: B.toFixed(2), products: carried.toFixed(2), unused: '0.00', notPlaced: B.minus(carried).toFixed(2), how: "each product's cost a unit times units a year" })
    if (!spendPlaced.isZero()) pots.push({ pot: "The site's rest", in: spendPlaced.toFixed(2), products: '0.00', unused: '0.00', notPlaced: spendPlaced.toFixed(2), how: 'nothing made in the year to share it by' })
  }

  // 4. The rest of what is not placed: lines not placed yet, files that disagree, lines placed outside in another file.
  for (const l of plLines.filter((x) => x.group === 'notPlaced' && x.placed == null)) miss(`${lineName(l.ref, l.name)}`, D(l.amount), 'not placed on the Plant map yet (Pools)')
  // A file split: the profit and loss sends its lines (wages, say) to another file, whose lines a person places. What
  // that file's placed lines carry into the pools is matched against what the profit and loss sends; the difference is
  // one line, its why naming that file's lines not placed yet or placed outside.
  const intoPots = (l: { placed: string | null }) => l.placed != null && ['place', 'rest', 'bills', 'parts'].includes(l.placed)
  if (books) {
    const F = sum(plLines.filter((l) => l.placed === 'file').map((l) => D(l.amount)))
    const placedO = sum(otherLines.filter(intoPots).map((l) => D(l.amount)))
    const notYet = sum(otherLines.filter((l) => l.placed == null).map((l) => D(l.amount)))
    const outsideO = sum(otherLines.filter((l) => l.placed === 'outside' || l.placed === 'file').map((l) => D(l.amount)))
    const where = others.length ? others.map((f) => f.name).join(', ') : 'another file (a payroll or asset list)'
    miss('Lines split in another file', F.minus(placedO), [
      `the profit and loss sends ${usd(F)} to be split in ${where}, whose lines placed at places, the rest, the bills or the parts come to ${usd(placedO)}`,
      notYet.isZero() ? null : `${usd(notYet)} of its lines are not placed yet`,
      outsideO.isZero() ? null : `${usd(outsideO)} of its lines are placed outside making there, though the profit and loss counts them in making`,
      others.length ? null : `no such file is read for ${year}`,
    ].filter(Boolean).join('; '))
  } else {
    for (const l of otherLines.filter((x) => x.placed == null)) miss(`${l.file}: ${l.name}`, D(l.amount), 'not placed on the Plant map yet (Pools)')
    for (const l of otherLines.filter((x) => x.placed === 'file')) miss(`${l.file}: ${l.name}`, D(l.amount), 'placed in another file again: place it at a place, the rest, the bills or the parts')
  }
  // A placement the ledger does not know (none today): named, unless a file split already counts it (with a profit and loss).
  for (const l of fed.filter((x) => x.placed != null && !['place', 'rest', 'bills', 'parts', 'file', 'outside'].includes(x.placed) && !(books && x.other))) miss(`${lineName(l.ref, l.name)}`, l.amount, `placed as ${l.placed}, which the ledger does not follow`)

  // 5. What is left that no line names: shown, never hidden.
  const placedSoFar = toProducts.plus(unused).plus(materialsAmount).plus(sum(notPlaced.map((n) => D(n.amount))))
  const residual = base.minus(placedSoFar)
  miss('No line yet', residual, 'the ledger cannot say where these dollars went: the records and the Plant map disagree', false)
  const notPlacedAmount = sum(notPlaced.map((n) => D(n.amount)))

  // The products, by product: units made from the records of the year, per unit when the unit is known.
  const made = (ws.site.made ?? []).filter((m) => m.year === year)
  const productNames = new Set(ws.products.map((p) => key(p.name)))
  const rows: LedgerProduct[] = [...products.entries()].map(([k, r]) => {
    const mine = made.filter((m) => key(m.name) === k)
    const units = mine.length ? sum(mine.map((m) => D(m.quantity))) : null
    const unitSet = [...new Set(mine.map((m) => m.unit ?? ''))]
    const unit = unitSet.length === 1 && unitSet[0] !== '' ? unitSet[0] : null
    const placesOut = [...r.places.entries()].map(([place, x]) => ({ place, hours: x.hours.toFixed(), amount: x.amount.toFixed(2) }))
    const total = sum(placesOut.map((x) => D(x.amount))).plus(r.carried).plus(r.share)
    const name = names.get(k) ?? k
    return {
      product: name, part: !productNames.has(k) && !/not split by product/.test(name), units: units?.toFixed() ?? null, unit, places: placesOut,
      carried: r.carried.toFixed(2), share: r.share.toFixed(2), total: total.toFixed(2), perUnit: units && units.gt(0) && unit ? total.div(units).toFixed(6) : null,
    }
  }).filter((r) => !D(r.total).isZero()).sort((a, b) => Number(a.part) - Number(b.part) || D(b.total).cmp(a.total))

  // Each line of the year's files: where a person placed it and where its dollars land.
  const keyOf = shares.find((r) => r.keys)?.keys?.cost.kind
  const goesTo = (placed: string | null, group: string, place: string | null): string => {
    if (group === 'sales') return 'sales'
    if (placed == null) return 'not placed yet'
    return ({ place: `${place ?? 'a place'}'s pool`, rest: "the site's rest", bills: 'the bills', parts: 'the parts', file: others.length ? others.map((f) => f.name).join(', ') : 'another file', outside: 'outside making' } as Record<string, string>)[placed] ?? placed
  }
  const landsIn = (placed: string | null, group: string, placeId: string | null, inMaking: boolean): string => {
    if (group === 'sales') return 'not a cost'
    if (placed === 'outside') return inMaking ? 'not placed yet (outside making there, in making here)' : 'not a cost of making'
    if (placed == null) return 'not placed yet'
    if (placed === 'parts') return 'materials'
    if (placed === 'bills' && !bills) return 'not placed yet (no bills are read for the year)'
    if (placed === 'bills') return shares.length ? 'the products: what the steps carry, the rest shared with the site\'s rest' : "the products, by each one's cost a unit"
    if (placed === 'rest') return shares.length ? `the products, shared by ${keyOf ? REST_KEY_WORDS[keyOf] : 'units made'}` : 'not placed yet (nothing made to share it by)'
    if (placed === 'file') return 'split by its lines there (listed below)'
    if (placed === 'place') {
      const p = placeId ? placeById.get(placeId) : undefined
      if (!p || p.rate !== 'pool') return 'not placed yet (its pool has no rate)'
      const s = p.hours && D(p.hours).gt(0) ? pct(D(p.usedHours ?? 0), D(p.hours)) : null
      return `the products and unused capacity${s != null ? ` (${s}% of its hours used)` : ''}`
    }
    return 'not placed yet'
  }
  const lines: LedgerLine[] = [
    ...plLines.map((l) => ({ file: l.file, ref: l.ref ?? '', name: l.name, amount: l.amount, goesTo: goesTo(l.placed ?? null, l.group, l.place ?? null), landsIn: landsIn(l.placed ?? null, l.group, l.placeId ?? null, false), inMaking: making(l) })),
    ...otherLines.map((l) => ({ file: l.file, ref: l.ref, name: l.name, amount: D(l.amount).toFixed(2), goesTo: goesTo(l.placed, 'cost', l.place), landsIn: landsIn(l.placed, 'cost', l.placeId, !!books), inMaking: !books && l.placed !== 'outside' })),
  ]

  const landings: Ledger['landings'] = ([['products', toProducts], ['unused', unused], ['materials', materialsAmount], ['notPlaced', notPlacedAmount]] as Array<[Landing, Decimal]>)
    .map(([k, a]) => ({ key: k, label: LANDING_WORDS[k], amount: a.toFixed(2), share: pct(a, base) }))
  const tied = residual.isZero()
  const baseWords = books ? 'what making cost' : "the site's bills"
  const said = !tied
    ? `${usd(residual)} has no line yet: see Not placed yet.`
    : notPlacedAmount.isZero() ? 'Every dollar has a line, and the lines add up to the cent.' : `Every dollar has a line, and the lines add up to the cent. ${usd(notPlacedAmount)} is not placed yet: see why below.`

  // The one computed insight: unused capacity, its share of the base, and each place's hours used.
  const withUnused = unusedPlaces.filter((p) => D(p.amount).gt(0))
  const insight = unused.gt(0)
    ? `Unused capacity is ${usd(unused)}, ${pct(unused, base)}% of ${baseWords} in ${year}. ${andList(withUnused.slice(0, 3).map((p) => `${p.place} used ${hoursWords(p.usedHours ?? 0)} of its ${hoursWords(p.hours ?? 0)} practical hours (${p.usedShare ?? '0.0'}%)`))}${withUnused.length > 3 ? `, and ${withUnused.length - 3} more places` : ''}. No product is charged for the hours left over: more work through ${withUnused.length === 1 ? 'that place' : 'those places'}, or fewer hours paid for there, is where that money is.`
    : null

  return {
    year,
    base: {
      from: books ? 'accounts' : 'bills', amount: base.toFixed(2), files: books ? books.files : [], simulated: !!books?.simulated || others.some((f) => f.simulated),
      sales: books?.sales ?? null, outside: books?.outside.amount ?? '0.00',
      said: books
        ? `From ${books.files.join(', ')}${books.simulated ? ' (simulated)' : ''}: every cost line of ${year} less ${usd(books.outside.amount)} placed outside making${books.outside.names.length ? ` (${books.outside.names.join(', ')})` : ''}.${books.sales ? ` Sales of ${usd(D(books.sales).abs())} are not a cost.` : ''}`
        : `No profit and loss is read for ${year}, so this follows the site's bills. Drop the profit and loss on Records to follow every dollar the plant spends.`,
    },
    headline: books ? `Where the ${usd(base)} it cost to make things in ${year} went` : `Where the ${usd(base)} of the site's bills in ${year} went`,
    landings, tied, said,
    products: { amount: toProducts.toFixed(2), rows, typedRates: D(flows.typedRates).isZero() ? null : D(flows.typedRates).toFixed(2) },
    unused: { amount: unused.toFixed(2), places: unusedPlaces },
    insight,
    materials: {
      amount: materialsAmount.toFixed(2), lines: materials.map((l) => ({ file: l.file, name: `${lineName(l.ref, l.name)}`, amount: l.amount.toFixed(2) })),
      said: "Placed in the parts on the Plant map. A product prices its parts from the Library, so these dollars are not in a product's cost.",
    },
    notPlaced: { amount: notPlacedAmount.toFixed(2), lines: notPlaced },
    lines, pots,
  }
}
