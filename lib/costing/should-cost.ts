// The should-cost sheet (V2 Phase 3g; v2 financial plan B.2): what one unit
// should cost at market rates, line by line, each line with its source, and
// carbon beside it where a factor is known:
//
//   materials   gross quantity x market price - scrap quantity x scrap price
//   labour      hours x loaded rate
//   machine     hours x machine (activity) rate
//   energy      quantity x price
//   overhead    a fraction of conversion (labour + machine) or of all cost
//   logistics   an amount per unit
//   margin      a fraction of cost
//
// Exact to eight places per unit (unit costs, numeric(21,8)); a batch total
// is per unit x quantity, to the cent. A line with no carbon factor is
// uncounted, never zero. Machine rates from an allocation run already carry
// the centre's energy when its pool holds energy: energy lines beside them
// would count it twice, and the sheet says so.

import { money, toDb, type Money } from '@/lib/exact-money'

export type Section = 'materials' | 'labour' | 'machine' | 'energy' | 'logistics'

export interface SheetLine {
  section: Section
  name: string
  /** Per unit of output: kg, h, kWh; logistics: 1 (an amount). */
  quantity: string
  unit: string
  /** Price per `unit`, exact text. */
  price: string
  source: string
  /** Materials: what comes back as scrap per unit, and its price. */
  scrap_quantity?: string | null
  scrap_price?: string | null
  /** kg CO2e per `unit`; null: uncounted. */
  kg_co2e_per_unit?: string | null
  carbon_source?: string | null
  /** Machine lines priced from an allocation run whose pool holds energy. */
  includes_energy?: boolean
}

export interface SheetInput {
  name: string
  /** One unit of output, named ("1 plated part", "1 bike"). */
  unit: string
  lines: SheetLine[]
  overhead?: { fraction: string; base: 'conversion' | 'cost'; source: string } | null
  margin?: { fraction: string; source: string } | null
  /** A batch to total, units. */
  quantity?: string | null
}

export interface SheetResult {
  name: string
  unit: string
  lines: Array<SheetLine & { amount: string; kg_co2e: string | null }>
  by_section: Record<Section | 'overhead', string>
  cost: string
  margin: string
  price: string
  kg_co2e: { counted: string; uncounted_lines: string[] }
  batch: { quantity: string; cost: string; price: string } | null
  warnings: string[]
}

const P = 8
const zero = () => money(0)!
const fraction = (v: string, what: string) => {
  const m = money(v)
  if (m === null || m.isNegative() || m.greaterThan(1)) throw new Error(`${what}: a fraction from 0 to 1`)
  return m
}

/** Price the sheet. Throws on a line without a source, or a negative quantity or price. */
export function priceSheet(input: SheetInput): SheetResult {
  const warnings: string[] = []
  const totals: Record<Section, Money> = { materials: zero(), labour: zero(), machine: zero(), energy: zero(), logistics: zero() }
  let kg = zero()
  const uncounted: string[] = []
  const lines = input.lines.map((l) => {
    if (!l.source || !l.source.trim()) throw new Error(`${l.name}: a price needs its source`)
    const q = money(l.quantity)!
    const p = money(l.price)!
    if (q.isNegative() || p.isNegative()) throw new Error(`${l.name}: quantity and price are zero or more`)
    let amount = q.times(p)
    if (l.section === 'materials' && l.scrap_quantity != null) {
      const sq = money(l.scrap_quantity)!
      if (sq.greaterThan(q)) throw new Error(`${l.name}: more scrap than material`)
      amount = amount.minus(sq.times(money(l.scrap_price ?? '0')!))
    }
    amount = amount.toDecimalPlaces(P)
    totals[l.section] = totals[l.section].plus(amount)
    let lineKg: string | null = null
    if (l.section === 'materials' || l.section === 'energy') {
      if (l.kg_co2e_per_unit == null) uncounted.push(l.name)
      else {
        const k = q.times(money(l.kg_co2e_per_unit)!).toDecimalPlaces(6)
        kg = kg.plus(k)
        lineKg = toDb(k, 6)
      }
    }
    return { ...l, amount: toDb(amount, P)!, kg_co2e: lineKg }
  })
  if (input.lines.some((l) => l.section === 'machine' && l.includes_energy) && input.lines.some((l) => l.section === 'energy')) {
    warnings.push("A machine rate here comes from a centre whose pool holds energy: the energy lines may count it twice.")
  }
  const conversion = totals.labour.plus(totals.machine)
  const direct = totals.materials.plus(conversion).plus(totals.energy).plus(totals.logistics)
  const overhead = input.overhead ? (input.overhead.base === 'conversion' ? conversion : direct).times(fraction(input.overhead.fraction, 'overhead')).toDecimalPlaces(P) : zero()
  const cost = direct.plus(overhead)
  const margin = input.margin ? cost.times(fraction(input.margin.fraction, 'margin')).toDecimalPlaces(P) : zero()
  const price = cost.plus(margin)
  const batch = input.quantity
    ? { quantity: input.quantity, cost: toDb(cost.times(money(input.quantity)!), 2)!, price: toDb(price.times(money(input.quantity)!), 2)! }
    : null
  return {
    name: input.name,
    unit: input.unit,
    lines,
    by_section: {
      materials: toDb(totals.materials, P)!,
      labour: toDb(totals.labour, P)!,
      machine: toDb(totals.machine, P)!,
      energy: toDb(totals.energy, P)!,
      logistics: toDb(totals.logistics, P)!,
      overhead: toDb(overhead, P)!,
    },
    cost: toDb(cost, P)!,
    margin: toDb(margin, P)!,
    price: toDb(price, P)!,
    kg_co2e: { counted: toDb(kg, 6)!, uncounted_lines: uncounted },
    batch,
    warnings,
  }
}
