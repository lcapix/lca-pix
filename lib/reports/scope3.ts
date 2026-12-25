/**
 * Scope 3, category by category (TR-9): the 15 categories of the GHG Protocol Corporate Value Chain (Scope 3) Standard,
 * each either counted (its tonnes and what they came from) or left out with its reason, in plain words. Never "left
 * out: nothing": a category the records cannot reach says so, and says what would count it.
 *
 * The reasons come from what the records hold for the year, never from a guess about the company: a category is not
 * called "not relevant" here (only the company can say that), only "not counted" and why.
 */
import Decimal from 'decimal.js'

/** The 15 categories, named as the Scope 3 Standard names them. */
export const SCOPE3_CATEGORIES: ReadonlyArray<{ n: number; name: string }> = [
  { n: 1, name: 'Purchased goods and services' },
  { n: 2, name: 'Capital goods' },
  { n: 3, name: 'Fuel- and energy-related activities (not in scope 1 or 2)' },
  { n: 4, name: 'Upstream transportation and distribution' },
  { n: 5, name: 'Waste generated in operations' },
  { n: 6, name: 'Business travel' },
  { n: 7, name: 'Employee commuting' },
  { n: 8, name: 'Upstream leased assets' },
  { n: 9, name: 'Downstream transportation and distribution' },
  { n: 10, name: 'Processing of sold products' },
  { n: 11, name: 'Use of sold products' },
  { n: 12, name: 'End-of-life treatment of sold products' },
  { n: 13, name: 'Downstream leased assets' },
  { n: 14, name: 'Franchises' },
  { n: 15, name: 'Investments' },
]

export interface Scope3Input {
  /** The period in words: "2024", or "1 Jan to 30 Jun 2024". */
  period: string
  /** Category 1 as the emission run counted it: at items' factors, by spend (secondary), received with carbon. */
  category1: { kg: string; fromItemsKg: string; spendKg: string; receivedKg: string }
  category5Kg: string
  /** T4, C1: categories 4, 6, 7 and 9, from the travel, commuting and freight rows the records hold. */
  activity?: Array<{ category: number; kg: string; rows: number; source: string }>
  /** What the records hold for the year. */
  purchaseBills: number
  wasteManifests: number
  /** Energy bought in the year (its upstream is category 3). */
  energy: Array<{ what: string; quantity: string; unit: string }>
  /** The inventory's uncounted lines that are scope 3 (purchases or waste with no factor), as reasons. */
  uncounted: Array<{ what: string; reason: string }>
  /** F2: what else is known of purchases: the products whose parts carry carbon per one made (cradle to gate), and the
   *  accounts' materials and bought-in work for the year (dollars, with no carbon yet). */
  products?: { withParts: string[]; booksMaterials: string | null; booksFile: string | null }
}

export interface Scope3Row {
  n: number
  name: string
  counted: boolean
  /** Tonnes CO2e, three places; null when left out. */
  t: string | null
  /** The exact kg behind it, for totals that round once; absent when left out. */
  kg?: string
  /** Counted: what it came from. Left out: why, and what would count it. */
  said: string
}

const D = (x: Decimal.Value) => new Decimal(x)
const t = (kg: Decimal) => kg.div(1000).toFixed(3)
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const grouped = (x: string) => Number(x).toLocaleString('en-US', { maximumFractionDigits: 3 })

const usdShort = (x: string) => `$${Number(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export function scope3Rows(x: Scope3Input): Scope3Row[] {
  const y = x.period
  const c1 = D(x.category1.kg), c5 = D(x.category5Kg)
  const notYet = (what: string) => `not counted: needs ${what}, which LCAPIX does not read yet`
  const said: Record<number, Scope3Row> = {}
  const ROWS: Record<number, string> = { 4: 'shipment', 6: 'trip', 7: 'commute', 9: 'shipment' }
  /** Counted from its rows when there are any; else left out, and what would count it. */
  const fromRows = (n: number, what: string): Scope3Row => {
    const a = x.activity?.find((c) => c.category === n)
    return a
      ? { n, name: '', counted: true, t: t(D(a.kg)), kg: D(a.kg).toFixed(), said: `${plural(a.rows, ROWS[n])} by distance, at ${a.source}` }
      : { n, name: '', counted: false, t: null, said: `not counted: no ${what} for ${y} in the records. Add them on Site, Carbon, or drop a file of them on Records` }
  }
  // 1: purchases, counted by the run at items' factors, by spend, or as received with their carbon.
  if (c1.gt(0)) {
    const parts = [
      D(x.category1.fromItemsKg).gt(0) ? `${t(D(x.category1.fromItemsKg))} t from purchases at their items' factors` : null,
      D(x.category1.spendKg).gt(0) ? `${t(D(x.category1.spendKg))} t from spend by industry (secondary data: an average per dollar)` : null,
      D(x.category1.receivedKg).gt(0) ? `${t(D(x.category1.receivedKg))} t from stock received with its carbon` : null,
    ].filter(Boolean)
    const rest = c1.minus(D(x.category1.fromItemsKg)).minus(D(x.category1.spendKg)).minus(D(x.category1.receivedKg))
    if (rest.gt(0)) parts.push(`${t(rest)} t from purchased water`)
    const left = x.uncounted.filter((u) => /category 1\b/.test(u.reason))
    said[1] = { n: 1, name: '', counted: true, t: t(c1), kg: c1.toFixed(), said: `${parts.join('; ')}${left.length ? `; ${plural(left.length, 'line')} still without a factor` : ''}` }
  } else {
    said[1] = {
      n: 1, name: '', counted: false, t: null,
      said: (x.purchaseBills > 0
        ? `not counted: ${plural(x.purchaseBills, 'purchase bill')} of ${y} in the records, none yet with an item's factor or an account mapped to an industry`
        : `not counted: no purchase bills or invoices for ${y} in the records`)
        // F2 (2026-12-10 walkthrough): say what is counted elsewhere, so this row and Products do not read as a contradiction.
        + (x.products?.withParts.length ? `. The products count their parts' carbon per one made (cradle to gate, on Products: ${x.products.withParts.join(', ')}), but the company's year of purchases is not added up from them` : '')
        + (x.products?.booksMaterials ? `. ${x.products.booksFile ?? 'The accounts'} hold ${usdShort(x.products.booksMaterials)} of materials and bought-in work for ${y}, in dollars with no carbon yet` : ''),
    }
  }
  said[2] = { n: 2, name: '', counted: false, t: null, said: notYet('capital purchases (equipment, buildings) kept apart from other purchases') }
  // 3: the upstream of the energy the site bought: its quantities are in the records, the factors are not.
  said[3] = {
    n: 3, name: '', counted: false, t: null,
    said: x.energy.length
      ? `not counted: the energy bought is in the records (${x.energy.map((e) => `${grouped(e.quantity)} ${e.unit} ${e.what}`).join(', ')}), but LCAPIX holds no factors yet for producing and delivering it (extraction, refining, grid losses)`
      : `not counted: no energy bills for ${y} in the records`,
  }
  said[4] = fromRows(4, 'freight for what the plant buys (weight and distance)')
  if (c5.gt(0)) said[5] = { n: 5, name: '', counted: true, t: t(c5), kg: c5.toFixed(), said: 'sewer and refuse bills at their factors' }
  else {
    const manifests = x.uncounted.filter((u) => /category 5\b/.test(u.reason))
    said[5] = {
      n: 5, name: '', counted: false, t: null,
      said: x.wasteManifests > 0 || manifests.length
        ? `not counted: ${plural(x.wasteManifests, 'waste manifest')} of ${y} in the records, with no waste factor yet`
        : `not counted: no waste manifests, refuse or sewer bills for ${y} in the records`,
    }
  }
  said[6] = fromRows(6, 'business trips (how, and how far)')
  said[7] = fromRows(7, 'commuting (how people travel to work, and how far)')
  said[8] = { n: 8, name: '', counted: false, t: null, said: notYet('the bills of buildings or equipment the company leases') }
  said[9] = fromRows(9, 'shipments to customers (weight and distance)')
  said[10] = { n: 10, name: '', counted: false, t: null, said: notYet('how customers process the products') }
  said[11] = { n: 11, name: '', counted: false, t: null, said: notYet('the energy the products use in use') }
  said[12] = { n: 12, name: '', counted: false, t: null, said: notYet('how the products are disposed of') }
  said[13] = { n: 13, name: '', counted: false, t: null, said: notYet('records of assets the company leases to others') }
  said[14] = { n: 14, name: '', counted: false, t: null, said: notYet('franchise records') }
  said[15] = { n: 15, name: '', counted: false, t: null, said: notYet('records of the company\'s investments') }
  return SCOPE3_CATEGORIES.map((c) => ({ ...said[c.n], n: c.n, name: c.name }))
}

/** Scope 3 in one line: the counted total, and how many categories are counted and left out. */
export function scope3Summary(rows: Scope3Row[]): { t: string | null; kg: string | null; counted: number; leftOut: number; said: string } {
  const counted = rows.filter((r) => r.counted)
  // Added exact, rounded once.
  const kg = counted.reduce((a, r) => a.plus(r.kg ?? D(r.t!).times(1000)), D(0))
  return {
    t: counted.length ? t(kg) : null, kg: counted.length ? kg.toFixed() : null, counted: counted.length, leftOut: rows.length - counted.length,
    said: counted.length
      ? `${t(kg)} t CO2e in ${plural(counted.length, 'category', 'categories')} (${counted.map((r) => r.n).join(', ')}); ${rows.length - counted.length} of 15 left out, each with its reason`
      : `not counted: all 15 categories left out, each with its reason`,
  }
}
