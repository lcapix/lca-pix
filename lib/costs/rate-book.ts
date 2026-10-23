// The rates a cost may be filled from automatically: each one published, with
// its source, table or series, period and the date it was read. A rate with
// no such source is not here, and a flow it would have priced is named for a
// person to cost instead (V2 rule, 2026-10-22: no synthetic data; a
// "representative" number with no citation does not fill a cost).
//
// Precedence when a step is priced: a live answer (EIA, BLS, cached in
// cost_rates) over this book; later, the plant's own purchase prices (Phase 3
// stock) over both.

import { convertQuantity } from '@/lib/units'
import { money, times, toDb, toNumber, UNIT_PLACES, type MoneyText } from '@/lib/exact-money'

export interface CitedRate {
  /** Dollars per one `per`. */
  rate: number
  per: string
  label: string
  /** Publisher and table or series. */
  source: string
  url: string
  /** The period the rate describes, e.g. "2025" or "May 2025". */
  period: string
  /** When the value was read from the source. */
  read: string
}

const EIA_EPM_5_3 = 'https://www.eia.gov/electricity/monthly/epm_table_grapher.php?t=epmt_5_03'
const EIA_NG_INDUSTRIAL = 'https://www.eia.gov/dnav/ng/hist/n3035us3a.htm'
const EIA_NG_HEAT = 'https://www.eia.gov/dnav/ng/ng_cons_heat_a_EPG0_VGTH_btucf_a.htm'
const USGS_MCS_2026 = 'https://pubs.usgs.gov/periodicals/mcs2026/'
const BLS_OEWS = 'https://www.bls.gov/oes/'

/** Industrial electricity, US average: 8.62 cents/kWh (preliminary). */
export const ELECTRICITY_INDUSTRIAL: CitedRate = {
  rate: 0.0862,
  per: 'kWh',
  label: 'Electricity, industrial, US average',
  source: 'EIA Electric Power Monthly, Table 5.3 (released 2026-09-24, 2025 preliminary)',
  url: EIA_EPM_5_3,
  period: '2025',
  read: '2026-10-22',
}

/** Electricity by EIA sector code (2025, preliminary): residential, commercial, industrial, all. */
export const ELECTRICITY_BY_SECTOR: Record<'RES' | 'COM' | 'IND' | 'ALL', CitedRate> = {
  RES: { ...ELECTRICITY_INDUSTRIAL, rate: 0.173, label: 'Electricity, residential, US average' },
  COM: { ...ELECTRICITY_INDUSTRIAL, rate: 0.1341, label: 'Electricity, commercial, US average' },
  IND: ELECTRICITY_INDUSTRIAL,
  ALL: { ...ELECTRICITY_INDUSTRIAL, rate: 0.1363, label: 'Electricity, all sectors, US average' },
}

/** Industrial natural gas, US average: $5.23 per thousand cubic feet. */
export const NATURAL_GAS_INDUSTRIAL: CitedRate = {
  rate: 5.23,
  per: 'Mcf',
  label: 'Natural gas, industrial, US average',
  source: 'EIA Natural Gas Prices, series N3035US3 (released 2026-09-30)',
  url: EIA_NG_INDUSTRIAL,
  period: '2025',
  read: '2026-10-22',
}

/** Heat content of natural gas consumed in the US, 2025: 1,036 Btu per cubic foot. */
export const NATURAL_GAS_BTU_PER_FT3 = { value: 1036, source: 'EIA Heat Content of Natural Gas Consumed (released 2026-09-30)', url: EIA_NG_HEAT, period: '2025' }

/**
 * A citation short enough for a stored source name (120 characters): the
 * publisher and table without the release note, and the period. The full
 * source and its link stay with the rate.
 */
export function citation(c: Pick<CitedRate, 'source' | 'period'>): string {
  return `${c.source.replace(/\s*\([^)]*\)\s*$/, '')}, ${c.period}`.slice(0, 120)
}

const lb = (centsPerLb: number) => centsPerLb / 100 / 0.45359237 // $/kg

/**
 * Metals, USGS Mineral Commodity Summaries 2026 (2025 estimates). Matched on
 * the substance name, and only the metal itself in its primary form: USGS
 * prices ingot or cathode, so an alloy, sheet, wire or plating chemical is a
 * different product and gets no automatic price. A metal not listed (steel:
 * USGS publishes a price index, not a price) has none either.
 */
export const METALS: Array<{ match: RegExp; rate: CitedRate }> = [
  {
    match: /^alumini?um(,?\s*(primary|ingot|primary ingot))?$/i,
    rate: { rate: lb(180), per: 'kg', label: 'Aluminum ingot, average US market (spot), 180 cents/lb', source: 'USGS Mineral Commodity Summaries 2026, Aluminum', url: USGS_MCS_2026, period: '2025 estimate', read: '2026-10-22' },
  },
  {
    match: /^copper(,?\s*(cathode|primary|primary cathode))?$/i,
    rate: { rate: lb(490), per: 'kg', label: 'Copper cathode, US producer (COMEX + premium), 490 cents/lb', source: 'USGS Mineral Commodity Summaries 2026, Copper', url: USGS_MCS_2026, period: '2025 estimate', read: '2026-10-22' },
  },
  {
    match: /^zinc(,?\s*(primary|slab|special high grade))?$/i,
    rate: { rate: lb(149), per: 'kg', label: 'Zinc, North American, 149 cents/lb', source: 'USGS Mineral Commodity Summaries 2026, Zinc', url: USGS_MCS_2026, period: '2025 estimate', read: '2026-10-22' },
  },
  {
    match: /^nickel(,?\s*(primary|cathode|briquettes?))?$/i,
    rate: { rate: 15000 / 1000, per: 'kg', label: 'Nickel, LME cash, $15,000/t', source: 'USGS Mineral Commodity Summaries 2026, Nickel', url: USGS_MCS_2026, period: '2025 estimate', read: '2026-10-22' },
  },
]

/**
 * National mean hourly wage by BLS OEWS occupation code, May 2025, read from
 * the BLS public data API (series OEUN0000000000000<code>03).
 */
export const OEWS_MAY_2025: Record<string, { rate: number; title: string }> = {
  '51-0000': { rate: 24.81, title: 'Production occupations' },
  '51-2090': { rate: 22.43, title: 'Miscellaneous assemblers and fabricators' },
  '51-4041': { rate: 28.52, title: 'Machinists' },
  '51-4121': { rate: 27.29, title: 'Welders, cutters, solderers, and brazers' },
  '51-9161': { rate: 26.11, title: 'Computer numerically controlled tool operators' },
  '51-9199': { rate: 21.34, title: 'Production workers, all other' },
}

/** The hourly wage for an occupation code, or null when the code is not in the book. */
export function laborRate(code: string): CitedRate | null {
  const hit = OEWS_MAY_2025[code]
  if (!hit) return null
  return {
    rate: hit.rate,
    per: 'h',
    label: `${hit.title} (${code}), national mean`,
    source: `BLS OEWS May 2025, series OEUN0000000000000${code.replace('-', '')}03`,
    url: BLS_OEWS,
    period: 'May 2025',
    read: '2026-10-22',
  }
}

export type EnergyCarrierId = 'electricity' | 'natural_gas'

/** Which carrier a substance is, by name; null for anything else. */
export function energyCarrier(substance: string): EnergyCarrierId | null {
  if (/electric/i.test(substance)) return 'electricity'
  if (/natural\s*gas|methane/i.test(substance)) return 'natural_gas'
  return null
}

/**
 * The dollars for `quantity` of an energy carrier in `unit`, from the book, or
 * the reason it cannot be priced. Electricity in any unit kWh converts from;
 * natural gas by volume (m3, ft3, Mcf) exactly, or by energy (MMBtu, therm,
 * kWh, MJ) through the cited heat content.
 */
export function energyPrice(
  carrier: EnergyCarrierId,
  quantity: number,
  unit: string,
):
  | { amount: MoneyText; quantity: number; unit: string; rate: number; rate_unit: string; cited: CitedRate; note?: string }
  | { reason: string } {
  // The amount is the quantity in the rate's unit times the rate, in exact
  // arithmetic, so the line a cost keeps (quantity, unit, rate) multiplies
  // back to it to the last of its eight places.
  const priced = (q: number, u: string, rate: number, cited: CitedRate, note?: string) => ({
    amount: toDb(times(q, rate))!,
    quantity: q,
    unit: u,
    rate,
    rate_unit: `$/${u}`,
    cited,
    ...(note ? { note } : {}),
  })
  if (carrier === 'electricity') {
    const kwh = convertQuantity(quantity, unit, 'kWh')
    if (!kwh) return { reason: `electricity in ${unit} does not convert to kWh` }
    return priced(kwh.quantity, 'kWh', ELECTRICITY_INDUSTRIAL.rate, ELECTRICITY_INDUSTRIAL)
  }
  const mcf = convertQuantity(quantity, unit, 'Mcf')
  if (mcf) return priced(mcf.quantity, 'Mcf', NATURAL_GAS_INDUSTRIAL.rate, NATURAL_GAS_INDUSTRIAL)
  const mmbtu = convertQuantity(quantity, unit, 'MMBtu')
  if (!mmbtu) return { reason: `natural gas in ${unit} is neither a volume nor an energy` }
  // 1 Mcf = 1,000 ft3 x 1,036 Btu/ft3 = 1.036 MMBtu, so $/MMBtu = $/Mcf / 1.036,
  // kept to eight places.
  const mmbtuPerMcf = money(NATURAL_GAS_BTU_PER_FT3.value)!.times(1000).div(1e6)
  // Eight places is under fifteen digits, so the number holds it exactly.
  const rate = toNumber(money(NATURAL_GAS_INDUSTRIAL.rate)!.div(mmbtuPerMcf).toDecimalPlaces(UNIT_PLACES))!
  return priced(
    mmbtu.quantity,
    'MMBtu',
    rate,
    NATURAL_GAS_INDUSTRIAL,
    `at ${NATURAL_GAS_BTU_PER_FT3.value} Btu/ft3 (${NATURAL_GAS_BTU_PER_FT3.source}, ${NATURAL_GAS_BTU_PER_FT3.period})`,
  )
}

// A compound (copper sulfate, nickel chloride: plating chemicals) or scrap,
// recycled or secondary metal is not the primary metal, and does not take its
// price.
const NOT_PRIMARY_METAL = /oxide|hydroxide|sulph|sulf|chlorid|nitrate|carbonate|cyanide|acetate|phosphate|fluorid|salt|solution|scrap|recycl|secondary|dross/i

/** The cited price for a material by name, or null. */
export function materialRate(substance: string): CitedRate | null {
  if (NOT_PRIMARY_METAL.test(substance)) return null
  return METALS.find((m) => m.match.test(substance))?.rate ?? null
}
