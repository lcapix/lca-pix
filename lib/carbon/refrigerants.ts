/**
 * Refrigerants (sprint V2, T4, C1): what a top-up counts as, in kg CO2e, at IPCC's AR6 100-year values.
 *
 * Gas put back into equipment replaces gas that leaked, so a service visit counts what went in less what was taken out
 * (the simplified material balance); a new unit's first fill has not leaked and is not counted.
 *
 * - Values: GHG Protocol, "IPCC Global Warming Potential Values", v2.0 (7 Aug 2024), the AR6 column.
 * - Blends by weight: EPA SNAP, "Compositions of Refrigerant Blends".
 * - HCFCs (R-22 and the like) are controlled by the Montreal Protocol: the GHG Protocol has them reported apart, outside
 *   the scopes, so they are worked out and shown but never added to scope 1.
 * - A blend's hydrocarbon part (propane, butane) has no value in the source: it is left out and named, never made zero.
 * - A gas the tables do not hold is not counted and says so; nothing here guesses.
 */
import { money, type Money } from '@/lib/exact-money'

export const AR6_SOURCE = { name: 'IPCC AR6 100-year values, in GHG Protocol, "IPCC Global Warming Potential Values" v2.0 (7 Aug 2024)', url: 'https://ghgprotocol.org/sites/default/files/2024-08/Global-Warming-Potential-Values%20%28August%202024%29.pdf' }
export const BLEND_SOURCE = { name: 'EPA SNAP, Compositions of Refrigerant Blends', url: 'https://www.epa.gov/snap/compositions-refrigerant-blends' }

/** AR6 100-year values, kg CO2e per kg. */
const GWP: Record<string, string> = {
  'HFC-23': '14600', 'HFC-32': '771', 'HFC-41': '135', 'HFC-125': '3740', 'HFC-134': '1260', 'HFC-134a': '1530', 'HFC-143': '364', 'HFC-143a': '5810',
  'HFC-152a': '164', 'HFC-161': '4.84', 'HFC-227ea': '3600', 'HFC-236cb': '1350', 'HFC-236ea': '1500', 'HFC-236fa': '8690', 'HFC-245ca': '787',
  'HFC-245fa': '962', 'HFC-365mfc': '914', 'HFC-43-10mee': '1600', 'HFO-1234yf': '0.501', 'HFO-1234ze(E)': '1.37', 'HFO-1336mzz(Z)': '2.08', 'HFO-1336mzz(E)': '18',
  'PFC-14': '7380', 'PFC-116': '12400', 'PFC-218': '9290', 'PFC-318': '10200', SF6: '24300', NF3: '17400', 'carbon dioxide': '1',
  // Montreal Protocol gases: outside the scopes.
  'HCFC-22': '1960', 'HCFC-123': '90.4', 'HCFC-124': '597', 'HCFC-141b': '860', 'HCFC-142b': '2300',
}
const outside = (part: string) => part.startsWith('HCFC-')
/** The inventory's gas families (GHG Protocol: HFCs, PFCs, SF6, NF3 each apart). */
export type GasFamily = 'HFCs' | 'PFCs' | 'SF6' | 'NF3' | 'CO2'
const familyOf = (part: string): GasFamily => (part.startsWith('PFC-') ? 'PFCs' : part === 'SF6' ? 'SF6' : part === 'NF3' ? 'NF3' : part === 'carbon dioxide' ? 'CO2' : 'HFCs')

/** Percent by weight. */
const BLENDS: Record<string, Record<string, string>> = {
  'R-401A': { 'HCFC-22': '53', 'HCFC-124': '34', 'HFC-152a': '13' },
  'R-401B': { 'HCFC-22': '61', 'HCFC-124': '28', 'HFC-152a': '11' },
  'R-401C': { 'HCFC-22': '33', 'HCFC-124': '52', 'HFC-152a': '15' },
  'R-402A': { 'HCFC-22': '38', 'HFC-125': '60', propane: '2' },
  'R-402B': { 'HCFC-22': '60', 'HFC-125': '38', propane: '2' },
  'R-403B': { 'HCFC-22': '56', propane: '5', 'PFC-218': '39' },
  'R-404A': { 'HFC-125': '44', 'HFC-134a': '4', 'HFC-143a': '52' },
  'R-406A': { 'HCFC-22': '55', 'HCFC-142b': '41', isobutane: '4' },
  'R-407A': { 'HFC-32': '20', 'HFC-125': '40', 'HFC-134a': '40' },
  'R-407B': { 'HFC-32': '10', 'HFC-125': '70', 'HFC-134a': '20' },
  'R-407C': { 'HFC-32': '23', 'HFC-125': '25', 'HFC-134a': '52' },
  'R-407D': { 'HFC-32': '15', 'HFC-125': '15', 'HFC-134a': '70' },
  'R-407F': { 'HFC-32': '30', 'HFC-125': '30', 'HFC-134a': '40' },
  'R-408A': { 'HCFC-22': '47', 'HFC-125': '7', 'HFC-143a': '46' },
  'R-409A': { 'HCFC-22': '60', 'HCFC-124': '25', 'HCFC-142b': '15' },
  'R-410A': { 'HFC-32': '50', 'HFC-125': '50' },
  'R-410B': { 'HFC-32': '45', 'HFC-125': '55' },
  'R-411A': { 'HCFC-22': '87.5', 'HFC-152a': '11', propylene: '1.5' },
  'R-411B': { 'HCFC-22': '94', 'HFC-152a': '3', propylene: '3' },
  'R-414A': { 'HCFC-22': '51', 'HCFC-124': '28.5', 'HCFC-142b': '16.5', isobutane: '4' },
  'R-414B': { 'HCFC-22': '50', 'HCFC-124': '39', 'HCFC-142b': '9.5', isobutane: '1.5' },
  'R-417A': { 'HFC-125': '46.6', 'HFC-134a': '50', 'n-butane': '3.4' },
  'R-420A': { 'HCFC-142b': '12', 'HFC-134a': '88' },
  'R-421A': { 'HFC-125': '58', 'HFC-134a': '42' },
  'R-421B': { 'HFC-125': '85', 'HFC-134a': '15' },
  'R-422A': { 'HFC-125': '85.1', 'HFC-134a': '11.5', isobutane: '3.4' },
  'R-422B': { 'HFC-125': '55', 'HFC-134a': '42', isobutane: '3' },
  'R-422C': { 'HFC-125': '82', 'HFC-134a': '15', isobutane: '3' },
  'R-422D': { 'HFC-125': '65.1', 'HFC-134a': '31.5', isobutane: '3.4' },
  'R-424A': { 'HFC-125': '50.5', 'HFC-134a': '47', 'n-butane': '1', isobutane: '0.9', isopentane: '0.6' },
  'R-426A': { 'HFC-125': '5.1', 'HFC-134a': '93', 'n-butane': '1.3', isobutane: '0.6' },
  'R-427A': { 'HFC-32': '15', 'HFC-125': '25', 'HFC-134a': '50', 'HFC-143a': '10' },
  'R-428A': { 'HFC-125': '77.5', 'HFC-143a': '20', propane: '0.6', isobutane: '1.9' },
  'R-434A': { 'HFC-125': '63.2', 'HFC-134a': '16', 'HFC-143a': '18', isobutane: '2.8' },
  'R-438A': { 'HFC-32': '8.5', 'HFC-125': '45', 'HFC-134a': '44.2', 'n-butane': '1.7', isopentane: '0.6' },
  'R-441A': { ethane: '3.1', propane: '54.8', 'n-butane': '36.1', isobutane: '6' },
  'R-442A': { 'HFC-32': '31', 'HFC-125': '31', 'HFC-134a': '30', 'HFC-152a': '3', 'HFC-227ea': '5' },
  'R-448A': { 'HFC-32': '26', 'HFC-125': '26', 'HFC-134a': '21', 'HFO-1234yf': '20', 'HFO-1234ze(E)': '7' },
  'R-449A': { 'HFC-32': '24.3', 'HFC-125': '24.7', 'HFC-134a': '25.7', 'HFO-1234yf': '25.3' },
  'R-450A': { 'HFC-134a': '42', 'HFO-1234ze(E)': '58' },
  'R-507A': { 'HFC-125': '50', 'HFC-143a': '50' },
  'R-508A': { 'HFC-23': '39', 'PFC-116': '61' },
  'R-508B': { 'HFC-23': '46', 'PFC-116': '54' },
  'R-513A': { 'HFC-134a': '44', 'HFO-1234yf': '56' },
}

/** Other names a service invoice uses: trade names from EPA's table, and the R-number of a single gas. */
const SAME: Record<string, string> = {
  Puron: 'R-410A', 'Suva 9100': 'R-410A', 'AZ-20': 'R-410A', 'HP-62': 'R-404A', 'FX-70': 'R-404A', 'AZ-50': 'R-507A', 'R-507': 'R-507A', 'Suva 95': 'R-508B',
  'KLEA 407A': 'R-407A', 'KLEA 407C': 'R-407C', AC9000: 'R-407C', 'Genetron Performax LT': 'R-407F', 'Solstice N-40': 'R-448A', 'Opteon XP-40': 'R-449A',
  'Solstice N-13': 'R-450A', 'Opteon XP-10': 'R-513A', 'ISCEON MO99': 'R-438A', 'ISCEON MO29': 'R-422D', 'ISCEON 79': 'R-422A', 'NU-22': 'R-417A', 'Forane 427A': 'R-427A',
  'Hot Shot': 'R-414B', 'MP-39': 'R-401A', 'MP-66': 'R-401B', 'HP-80': 'R-402A', 'HP-81': 'R-402B', 'FX-10': 'R-408A', 'FX-56': 'R-409A',
  'R-23': 'HFC-23', 'R-32': 'HFC-32', 'R-125': 'HFC-125', 'R-134a': 'HFC-134a', 'R-143a': 'HFC-143a', 'R-152a': 'HFC-152a', 'R-227ea': 'HFC-227ea', 'FM-200': 'HFC-227ea',
  'R-236fa': 'HFC-236fa', 'R-245fa': 'HFC-245fa', 'R-1234yf': 'HFO-1234yf', 'R-1234ze(E)': 'HFO-1234ze(E)', 'R-1234ze': 'HFO-1234ze(E)', 'R-14': 'PFC-14', 'R-116': 'PFC-116',
  'R-218': 'PFC-218', 'R-318': 'PFC-318', 'R-22': 'HCFC-22', 'R-123': 'HCFC-123', 'R-124': 'HCFC-124', 'R-141b': 'HCFC-141b', 'R-142b': 'HCFC-142b', 'R-744': 'carbon dioxide', CO2: 'carbon dioxide',
  'sulfur hexafluoride': 'SF6', 'nitrogen trifluoride': 'NF3',
}
const key = (x: string) => x.toLowerCase().replace(/refrigerant|freon|®|™/g, '').replace(/[^a-z0-9]/g, '')
const NAMES = new Map<string, string>([...Object.keys(GWP), ...Object.keys(BLENDS)].map((n) => [key(n), n] as [string, string]).concat(Object.entries(SAME).map(([a, b]) => [key(a), b] as [string, string])))

/** The gas an invoice names, as the tables name it; null when they do not hold it. "R410A", "Freon R-410a" and "Puron" are R-410A. */
export function gasNamed(written: string): string | null {
  const k = key(written)
  return NAMES.get(k) ?? NAMES.get(`r${k}`) ?? null
}
/** Every gas a person can pick, blends first as service invoices name them. */
export const GASES: string[] = [...Object.keys(BLENDS), ...Object.entries(SAME).filter(([a, b]) => /^R-\d/.test(a) && !BLENDS[b] && a !== 'R-1234ze').map(([a]) => a), 'SF6']

export interface GasPart { gas: string; percent: string; gwp: string | null; outside: boolean }
/** What the gas is made of, with each part's value (null: the source gives none). */
export function gasParts(gas: string): GasPart[] | null {
  const n = gasNamed(gas)
  if (!n) return null
  const parts = BLENDS[n] ?? { [n]: '100' }
  return Object.entries(parts).map(([g, percent]) => ({ gas: g, percent, gwp: GWP[g] ?? null, outside: outside(g) }))
}

const D = (x: string) => money(x)!
/** Exact by definition: 1 lb = 0.45359237 kg, 16 oz to the lb. */
export const KG_PER = { kg: '1', lb: '0.45359237', oz: '0.028349523125' } as const
export type GasUnit = keyof typeof KG_PER

export interface RefrigerantCarbon {
  /** The gas as the tables name it. */
  gas: string | null
  /** Net kg of gas that leaked: put in less taken out. */
  netKg: Money
  /** Scope 1, kg CO2e. Null: not counted, and `why` says why. */
  kg: Money | null
  byFamily: Partial<Record<GasFamily, Money>>
  /** HCFCs, outside the scopes, kg CO2e. */
  outsideKg: Money
  why: string | null
  /** The sum in words, for the trace. */
  said: string
}

export function refrigerantCarbon(e: { gas: string; added: string; recovered?: string | null; unit: GasUnit; firstFill?: boolean }): RefrigerantCarbon {
  const zero = D('0')
  const per = D(KG_PER[e.unit])
  const netUnits = D(e.added).minus(e.recovered ? D(e.recovered) : zero)
  const netKg = netUnits.times(per)
  const gas = gasNamed(e.gas), parts = gasParts(e.gas)
  const none = (why: string, kg: Money | null = null): RefrigerantCarbon => ({ gas, netKg, kg, byFamily: {}, outsideKg: zero, why, said: why })
  if (e.firstFill) return none('the first fill of new equipment: nothing leaked, so nothing is counted', zero)
  if (!gas || !parts) return none(`no AR6 value for "${e.gas}" in the source LCAPIX uses`)
  if (netUnits.isNegative()) return none('more gas was taken out than put in: check the two amounts')
  if (parts.every((p) => p.gwp === null)) return none(`the source gives no AR6 value for ${gas}`)
  let kg = zero, out = zero
  const byFamily: Partial<Record<GasFamily, Money>> = {}
  for (const p of parts) {
    if (p.gwp === null) continue
    const k = netKg.times(D(p.percent)).div(100).times(D(p.gwp))
    if (p.outside) { out = out.plus(k); continue }
    kg = kg.plus(k)
    const f = familyOf(p.gas)
    byFamily[f] = (byFamily[f] ?? zero).plus(k)
  }
  const amount = `${e.recovered && !D(e.recovered).isZero() ? `(${e.added} - ${e.recovered})` : e.added} ${e.unit}${e.unit === 'kg' ? '' : ` x ${KG_PER[e.unit]} kg`}`
  const inScope = parts.filter((p) => p.gwp !== null && !p.outside), left = parts.filter((p) => p.gwp === null), apart = parts.filter((p) => p.outside)
  const value = parts.length === 1 ? parts[0].gwp! : `(${inScope.map((p) => `${p.percent}% ${p.gas} at ${p.gwp}`).join(' + ')})`
  const said = [
    inScope.length ? `${amount} of ${gas} x ${value} = ${kg.toDecimalPlaces(3).toFixed()} kg CO2e` : `${amount} of ${gas}: nothing in scope 1`,
    apart.length ? `${apart.map((p) => p.gas).join(' and ')} is reported outside the scopes: ${out.toDecimalPlaces(3).toFixed()} kg CO2e` : null,
    left.length ? `${left.map((p) => `${p.percent}% ${p.gas}`).join(' and ')} is left out: the source gives it no value` : null,
  ].filter(Boolean).join('; ')
  return { gas, netKg, kg, byFamily, outsideKg: out, why: null, said }
}
