// Reference rates: the numbers a cost may use when no live answer (BLS, EIA)
// is available. Every price here is published, with its source and period,
// in lib/costs/rate-book.ts; this module keeps the names the rest of the code
// imports. A price with no published source is not kept (2026-10-22: no
// synthetic data), so a flow or step it would have priced says "no published
// price" and a person enters it.
//
// Removed for having no citation: the all-sector "$0.13/kWh", natural gas in
// "$/kWh-equivalent", plastics, glass, paper, wood, steel (USGS publishes an
// index, not a price), freight per tonne-km, coal, fuel oil, LPG, diesel and
// wood fuel, and the "generic material $1.50/kg" fallback.

import { money, toNumber } from '@/lib/exact-money'
import {
  citation,
  ELECTRICITY_INDUSTRIAL,
  ELECTRICITY_BY_SECTOR,
  NATURAL_GAS_INDUSTRIAL,
  OEWS_MAY_2025,
  energyCarrier,
  energyPrice,
  materialRate,
} from '@/lib/costs/rate-book'

/** When the reference book was last read against its sources. */
export const REFERENCE_VINTAGE = '2026-10'

const occupation = (code: string) => {
  const o = OEWS_MAY_2025[code]
  return { rate: o.rate, label: `${o.title} (${code})`, soc: code }
}

// ── Labor: USD / hour (BLS OEWS May 2025 national mean) ─────────────────────
export const LABOR_RATES: Record<string, { rate: number; label: string; soc: string }> = {
  welder: occupation('51-4121'),
  machinist: occupation('51-4041'),
  assembler: occupation('51-2090'),
  cnc: occupation('51-9161'),
  /** The production occupations group mean: used when no closer occupation is named. */
  generic: occupation('51-0000'),
}

// ── Energy: USD / kWh, and natural gas USD / Mcf (EIA, 2025) ────────────────
export const ENERGY_RATES = {
  electricity_industrial: { rate: ELECTRICITY_INDUSTRIAL.rate, label: 'Electricity, industrial US avg 2025 (EIA)' },
  electricity_commercial: { rate: ELECTRICITY_BY_SECTOR.COM.rate, label: 'Electricity, commercial US avg 2025 (EIA)' },
  electricity_residential: { rate: ELECTRICITY_BY_SECTOR.RES.rate, label: 'Electricity, residential US avg 2025 (EIA)' },
  natural_gas_industrial: { rate: NATURAL_GAS_INDUSTRIAL.rate, label: 'Natural gas, industrial US avg 2025 (EIA), $/Mcf' },
}

// ── Material: USD / kg (USGS Mineral Commodity Summaries 2026) ──────────────
/** The published price for a material by name, or null (no generic price). */
export function pickMaterialRate(nameOrSubstance?: string | null): { rate: number; label: string } | null {
  const r = nameOrSubstance ? materialRate(nameOrSubstance) : null
  return r ? { rate: r.rate, label: r.label } : null
}

// ── Grid carbon intensity: kg CO2-eq / kWh ──────────────────────────────────
// Used ONLY to fill a genuine gap (a zone with no factor on file). The US and
// Global values are kept consistent with the audited characterization factors
// (migrate-009): US = EPA eGRID 2023 national average (0.350), Global = Ember
// 2024 (0.473) — so a gap-fill can never reintroduce a coarser number than the
// engine already trusts. Other zones are Electricity Maps published yearly
// averages; refine them against a cited source before treating as ground truth.
export const GRID_CARBON: Record<string, { factor: number; label: string }> = {
  US:     { factor: 0.350, label: 'United States (EPA eGRID 2023 avg)' },
  'US-CAL-CISO': { factor: 0.24, label: 'California (CAISO)' },
  EU:     { factor: 0.25, label: 'European Union (avg)' },
  FR:     { factor: 0.05, label: 'France' },
  DE:     { factor: 0.38, label: 'Germany' },
  GB:     { factor: 0.21, label: 'Great Britain' },
  CN:     { factor: 0.55, label: 'China' },
  IN:     { factor: 0.63, label: 'India' },
  NO:     { factor: 0.03, label: 'Norway' },
  Global: { factor: 0.473, label: 'Global (Ember 2024 avg)' },
}

// ── Helpers ─────────────────────────────────────────────────────────────────
export function getLaborRate(nameOrType?: string | null) {
  const s = (nameOrType || '').toLowerCase()
  if (/weld/.test(s)) return LABOR_RATES.welder
  if (/machin|mill|lathe|cnc/.test(s)) return LABOR_RATES.cnc
  if (/assembl/.test(s)) return LABOR_RATES.assembler
  return LABOR_RATES.generic
}

export function getEnergyRate() {
  return ENERGY_RATES.electricity_industrial
}

export function getGridCarbon(region?: string | null) {
  if (region && GRID_CARBON[region]) return GRID_CARBON[region]
  return GRID_CARBON.US
}

/** Classify an energy-carrier substance by name; null if it is not a carrier. */
export function classifyEnergyCarrier(substance?: string | null): string | null {
  const s = (substance || '').toLowerCase()
  if (/electric/.test(s)) return 'electricity'
  if (/natural\s*gas|methane/.test(s)) return 'natural_gas'
  if (/coal|lignite|anthracite/.test(s)) return 'coal'
  if (/fuel\s*oil|distillate|heavy fuel|\bhfo\b|#\s*\d\s*fuel/.test(s)) return 'fuel_oil'
  if (/\blpg\b|propane|liquefied petroleum/.test(s)) return 'lpg'
  if (/diesel|gas\s*oil/.test(s)) return 'diesel'
  if (/\bwood\b|biomass|wood residual/.test(s)) return 'wood'
  return null
}

/**
 * The published price per one `unit` of an energy carrier: industrial
 * electricity in any unit kWh converts from, natural gas by volume or (through
 * EIA's heat content) by energy. One rule for the Cost view, the import's
 * costs and a step's cost from its flows, so one flow gets one price. Null for
 * a carrier with no published price (coal, fuel oil, LPG, diesel, wood).
 */
export function energyReferencePrice(substance: string, unit: string): { rate: number; label: string } | null {
  const carrier = energyCarrier(substance)
  if (!carrier) return null
  const one = energyPrice(carrier, 1, unit)
  if ('reason' in one) return null
  return { rate: toNumber(money(one.amount))!, label: citation(one.cited) }
}
