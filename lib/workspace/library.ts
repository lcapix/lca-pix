/**
 * The Library a company starts with (finish plan, M1): items with cited prices and factors, drawn from the stage B
 * acceptance cases (03b), the material-class factors 03b cites, and the site factors and market rates the Books rate
 * book holds. Every value carries its source; nothing here is invented.
 */
import type { Item, Source } from '@/lib/model/types'
import Decimal from 'decimal.js'
import { factorOfPick } from '@/lib/factors/materials'
import { IMPACT_CODES } from '@/lib/model/impacts'
import { PICKED } from '@/lib/factors/uslci-picked'
import { siteGridFactor } from '@/lib/plant/grid'

/** eGRID2023's US average per kWh as CO2e, the same figure a site on the US average gets. */
export const US_AVERAGE_KG_PER_KWH = siteGridFactor('US')!.value

export const study = (what: string): Source => ({ label: `bracket study quantity, ${what} (illustrative)`, kind: 'typed' })
const bls = (soc: string, title: string): Source => ({ label: `BLS OEWS May 2025, ${soc} ${title}, mean hourly wage`, kind: 'published', year: 2025 })

export const STEEL_PRICE = '1.27872297' // 1,637,002 / 1,280,185 ($1,000s per tonne, so $ per kg), 8 places

export const BRACKET_ITEMS: Record<string, Item> = {
  steel: {
    id: 'steel', name: 'Steel sheet, 2 mm cold-rolled', category: 'material',
    prices: [{ value: STEEL_PRICE, perUnit: 'kg', source: { label: 'U.S. Census Bureau FT-900A supplement, imports of cold-rolled sheet, Dec 2025: $1,637,002k / 1,280,185 t', kind: 'published', year: 2025 } }],
    // R1 (doc 14): USLCI cold-rolled coil, North America, every TRACI 2.1 category (was worldsteel's global 1.92, carbon only).
    factors: [factorOfPick('steel_crc')],
  },
  powder: {
    id: 'powder', name: 'Polyester powder coating', category: 'material',
    prices: [{ value: '22.13', perUnit: 'kg', source: { label: 'Prismatic Powders product page, $10.04/lb (retail, weak)', kind: 'published', year: 2026 } }],
    // Region: made in the United States (Ohio), as One Click LCA's listing of EPD11149 gives its country of production.
    factors: [{ value: '4.90', perUnit: 'kg', rule: 'supplier', region: 'US', source: { label: 'Sherwin-Williams EPD11149, POWDURA 3000 polyester, A1-A3', kind: 'published', year: 2025 } }],
  },
  argon: {
    id: 'argon', name: 'Argon', category: 'consumable',
    prices: [{ value: '1.50', perUnit: 'kg', source: { label: 'typed in the stored study ($0.03 for 0.02 kg); no public price found', kind: 'typed' } }],
    factors: [{ value: '1.25', perUnit: 'kg', rule: 'industry', region: 'Germany', source: { label: 'BAFA (Germany) Informationsblatt CO2-Faktoren v3.4 (in force from 2026-06-01), argon', kind: 'published', year: 2026 } }],
  },
  electricity: {
    id: 'electricity', name: 'Electricity', category: 'energy',
    prices: [{ value: '0.0862', perUnit: 'kWh', source: { label: 'EIA Electric Power Monthly, industrial average', kind: 'published', year: 2025 } }],
    // Carbon: eGRID's US average; the other categories: the US Electricity Baseline's US grid mix per kWh (R1).
    factors: [{
      // R1: eGRID's US average is a national (regional) average, not a global one. R4: worked from eGRID's own US row
      // as CO2e (CO2, CH4 and N2O at AR6), as the site grid and the bills' run count it (lib/plant/grid.ts); it was
      // 0.350, the CO2 alone rounded, so a site on the US average kept a second, lower US average.
      value: US_AVERAGE_KG_PER_KWH, perUnit: 'kWh', rule: 'industry', region: 'US', dataset: PICKED.grid_us.id,
      impacts: Object.fromEntries(IMPACT_CODES.map((k) => [k, new Decimal(PICKED.grid_us.impacts[k]).times('3.6').toString()])),
      impactSources: Object.fromEntries(IMPACT_CODES.map((k) => [k, `USLCI: ${PICKED.grid_us.name}, ${PICKED.grid_us.year} data, per MJ x 3.6`])),
      source: { label: 'EPA eGRID 2023, US average, AR6 (the site grid replaces it once the product has a site)', kind: 'published', year: 2023 },
    }],
  },
  welder: { id: 'welder', name: 'Labour, welders and cutters', category: 'labour', prices: [{ value: '27.29', perUnit: 'h', source: bls('51-4121', 'welders, cutters, solderers and brazers') }], factors: [] },
  machinist: { id: 'machinist', name: 'Labour, machinists', category: 'labour', prices: [{ value: '28.52', perUnit: 'h', source: bls('51-4041', 'machinists') }], factors: [] },
  production: { id: 'production', name: 'Labour, production occupations', category: 'labour', prices: [{ value: '24.81', perUnit: 'h', source: bls('51-0000', 'production occupations') }], factors: [] },
  tape: {
    id: 'tape', name: 'Carton sealing tape, 2 in x 110 yd', category: 'packaging', prices: [],
    // Region: the ACC study's own scope, "the manufacture of PP resin in North America" (p. 5; plant data 2015-2016).
    factors: [{ value: '0.004124', perUnit: 'm', rule: 'industry', region: 'North America', source: { label: 'ACC / Franklin Associates 2021, polypropylene resin 1.548 kg/kg x Uline S-423 roll 0.268 kg per 100.6 m', kind: 'published', year: 2021 } }],
  },
  bracket: { id: 'bracket', name: 'Painted steel bracket', category: 'made', recipeId: 'bracket-v1', prices: [], factors: [] },
}


/** The Library's items: the bracket study's cited materials, energy and labour (the made bracket itself is not a Library item). */
export const LIBRARY_ITEMS: Record<string, Item> = Object.fromEntries(Object.entries(BRACKET_ITEMS).filter(([k]) => k !== 'bracket'))

/** Site factors (03b section A; the Books factor table). */
export const SITE_FACTORS = {
  gridLocation: { value: '0.415467', perUnit: 'kWh', source: { label: 'EPA eGRID2023, RFC West, AR6', kind: 'published', year: 2023 } as Source },
  gridResidual: { value: '0.416300', perUnit: 'kWh', source: { label: 'Green-e residual mix 2025 (2023 data), RFC West', kind: 'published', year: 2023 } as Source },
  naturalGas: { value: '53.1143', perUnit: 'MMBtu', source: { label: 'EPA GHG Emission Factors Hub, Jan 2025, natural gas, AR6', kind: 'published', year: 2025 } as Source },
}
/** 1 MMBtu in kWh (exact by definition of the Btu used by EIA: 1 kWh = 3,412.14 Btu). */
export const KWH_PER_MMBTU = '293.0710702'
