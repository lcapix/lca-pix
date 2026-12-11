/**
 * The pure half of pricing from the plant's purchases (lib/items/purchase-prices.ts writes): a purchases reading's
 * lines added up by item, each item's price (the year's spend / quantity, per its one unit), and the price's source
 * label, which names the file, the item and the rows. The Site ledger (lib/workspace/ledger.ts) reads the same items
 * and finds the parts priced from them by the label's prefix.
 */
import Decimal from 'decimal.js'
import { clip } from '@/lib/text/clip'

const D = (x: Decimal.Value) => new Decimal(x)
/** A name as item_identities keys it (lib/items/identities.ts normName; a unit test holds the two equal). */
export const normName = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()
export const usd = (x: Decimal.Value) => `$${D(x).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`
export const grouped = (x: Decimal.Value) => {
  const [i, f] = D(x).toFixed().split('.')
  return `${i.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${f ? `.${f}` : ''}`
}

/** A price is kept to 6 places, as an invoice's price is (lib/items/identities.ts confirmName). */
export const PRICE_PLACES = 6

export interface PurchaseLine { ref: string; fields: Record<string, unknown> }

/** One item of a purchases ledger, its lines added up. */
export interface PurchasedItem {
  /** The item as the lines name it (their item column, else their description). */
  name: string
  /** Its lines' unit and quantity, when every line gives a quantity in that one unit. */
  unit: string | null
  quantity: string | null
  amount: string
  lines: number
  /** The rows of the file its lines are on, as the reading names them ("row 5"). */
  rows: number[]
  /** The rows whose amount a person gave (the file left it blank, and Records asked), when there are any. */
  given?: number[]
  accounts: string[]
  /** The year's spend over the quantity, to 6 places; null when the lines give no price (why says so). */
  price: string | null
  why: string | null
}

const rowOf = (ref: string) => { const m = /\brow (\d+)\s*$/.exec(ref); return m ? Number(m[1]) : null }
const text = (v: unknown) => (v == null ? '' : String(v).trim())

/** The year a purchases reading is of: its own year, else the year its first line is dated. */
export function purchaseYear(values: Record<string, unknown>): number | null {
  if (Number.isInteger(Number(values.year)) && Number(values.year) > 1900) return Number(values.year)
  const start = text(values.period_start)
  return /^\d{4}-/.test(start) ? Number(start.slice(0, 4)) : null
}

/**
 * The items of a purchases reading, each with its lines added up and, when every line gives a quantity in one unit,
 * its price. inYear: only the lines dated in that year (an undated line counts), for the Site ledger's year.
 */
export function purchasedItems(lines: PurchaseLine[], inYear?: number | null): PurchasedItem[] {
  const by = new Map<string, { name: string; amount: Decimal; qty: Decimal; units: Set<string>; unstated: number; lines: number; rows: number[]; given: number[]; accounts: Set<string> }>()
  for (const l of lines) {
    const f = l.fields ?? {}
    const amount = Number(f.amount)
    if (!Number.isFinite(amount)) continue
    const date = text(f.date)
    if (inYear != null && /^\d{4}-/.test(date) && Number(date.slice(0, 4)) !== inYear) continue
    const name = text(f.item) || text(f.description) || (text(f.account) ? `account ${text(f.account)}, no item named` : 'no item named')
    const k = normName(name)
    const it = by.get(k) ?? by.set(k, { name, amount: D(0), qty: D(0), units: new Set(), unstated: 0, lines: 0, rows: [], given: [], accounts: new Set() }).get(k)!
    it.amount = it.amount.plus(D(String(f.amount)))
    it.lines++
    const q = f.quantity == null || text(f.quantity) === '' ? null : Number(f.quantity)
    if (q != null && Number.isFinite(q)) { it.qty = it.qty.plus(D(String(f.quantity))); if (text(f.unit)) it.units.add(text(f.unit)); else it.unstated++ } else it.unstated++
    const row = rowOf(l.ref)
    if (row != null) it.rows.push(row)
    if (row != null && text(f.amount_given) === 'yes') it.given.push(row)
    if (text(f.account)) it.accounts.add(text(f.account))
  }
  return [...by.values()].map((it) => {
    const oneUnit = it.units.size === 1 && !it.unstated
    const why = !text(it.name) || /no item named$/.test(it.name) ? 'its lines name no item'
      : it.unstated === it.lines ? 'its lines give no quantity (bought by the dollar)'
        : it.unstated ? `${it.unstated} of its ${it.lines} lines give no quantity and unit`
          : it.units.size > 1 ? `bought in more than one unit (${[...it.units].join(', ')})`
            : it.qty.lte(0) ? 'its quantities add up to zero'
              : null
    const priced = oneUnit && why == null
    return {
      name: it.name, unit: oneUnit ? [...it.units][0] : null, quantity: oneUnit ? it.qty.toFixed() : null, amount: it.amount.toDecimalPlaces(2).toFixed(2), lines: it.lines,
      rows: it.rows.sort((a, b) => a - b), ...(it.given.length ? { given: it.given.sort((a, b) => a - b) } : {}), accounts: [...it.accounts].sort(),
      price: priced ? it.amount.div(it.qty).toDecimalPlaces(PRICE_PLACES, Decimal.ROUND_HALF_UP).toFixed() : null, why,
    }
  }).sort((a, b) => a.name.localeCompare(b.name))
}

/** The rows in words: each row when they fit, else the first and last and how many. */
export function rowsWords(rows: number[], room = 120): string {
  if (!rows.length) return 'no row named'
  const all = `row${rows.length === 1 ? '' : 's'} ${rows.join(', ')}`
  return all.length <= room ? all : `rows ${rows[0]} to ${rows[rows.length - 1]} (${rows.length} lines)`
}

/** Every price from a purchases file starts with this: the file, then the item (the Site ledger finds them by it). */
export const purchaseLabelPrefix = (file: string, item: string) => `${file}: ${item}, `

/** The price's source: the file, the item, what was bought for what, and the rows ("names the file and the rows"). */
export function purchaseLabel(file: string, it: PurchasedItem, year: number | null): string {
  const head = `${purchaseLabelPrefix(file, it.name)}${grouped(it.quantity ?? 0)} ${it.unit} for ${usd(it.amount)}${year ? ` in ${year}` : ''}, the year's spend / quantity`
  // A row whose amount a person gave (the file left it blank) is named, so the price traces to the answer as well.
  const given = it.given?.length ? `; ${rowsWords(it.given, 40)} ${it.given.length === 1 ? 'its amount' : 'their amounts'} as a person gave ${it.given.length === 1 ? 'it' : 'them'}` : ''
  return clip(`${head} (${rowsWords(it.rows, Math.max(40, 250 - head.length - given.length))}${given})`, 255)
}

/** The price row a purchases item gives (record), in force from the start of the purchases' year. */
export function purchasePrice(file: string, it: PurchasedItem, year: number | null) {
  return {
    value: it.price!, perUnit: it.unit!, ...(year ? { validFrom: `${year}-01-01` } : {}),
    source: { label: purchaseLabel(file, it, year), kind: 'record' as const, ...(year ? { year } : {}) },
  }
}
