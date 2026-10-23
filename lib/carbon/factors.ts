// Reference greenhouse gas factors (V2 Phase 4; decision D5: IPCC AR6
// 100-year values), as published, gas by gas, so the CO2e is computed here
// with the GWPs below rather than taken from a source's own (older) CO2e:
//
//  - Electricity: EPA eGRID2023 total output emission rates by subregion
//    (lb per MWh of CO2, CH4 and N2O), as EPA's GHG Emission Factors Hub
//    (last modified January 15, 2025) prints them in Table 6.
//  - Fuels: the same hub's Table 1 (stationary combustion, kg CO2 and g CH4
//    and g N2O per mmBtu, with each fuel's heat content) and Table 7
//    (purchased steam and heat, per mmBtu).
//  - GWPs: IPCC AR6, as the GHG Protocol tabulates them (Global Warming
//    Potential Values, version 2.0, August 7, 2024). Its guidance: methane
//    from combustion takes the non-fossil value, 27.0 (the fossil 29.8 adds
//    the CO2 the methane oxidises to, already counted as combustion CO2).
//
// A pound is 0.45359237 kg exactly (the international avoirdupois pound).

import { money, type Money } from '@/lib/exact-money'

export const GWP_AR6 = {
  co2: '1',
  ch4_combustion: '27.0',
  ch4_fossil: '29.8',
  n2o: '273',
  source: 'IPCC AR6 100-year GWPs, GHG Protocol "Global Warming Potential Values" v2.0 (2024-08-07); combustion methane at the non-fossil value per its guidance',
} as const

export const KG_PER_LB = '0.45359237'

export const EPA_HUB_2025 = {
  title: 'EPA GHG Emission Factors Hub, last modified January 15, 2025',
  url: 'https://www.epa.gov/system/files/documents/2025-01/ghg-emission-factors-hub-2025.pdf',
}

/** eGRID2023's 27 subregions' total output emission rates, lb per MWh (EPA hub 2025, Table 6), and "US", the US average. */
export const EGRID_2023: ReadonlyArray<{ region: string; name: string; co2_lb_per_mwh: string; ch4_lb_per_mwh: string; n2o_lb_per_mwh: string }> = [
  { region: 'AKGD', name: 'ASCC Alaska Grid', co2_lb_per_mwh: '899.0', ch4_lb_per_mwh: '0.086', n2o_lb_per_mwh: '0.012' },
  { region: 'AKMS', name: 'ASCC Miscellaneous', co2_lb_per_mwh: '519.4', ch4_lb_per_mwh: '0.026', n2o_lb_per_mwh: '0.004' },
  { region: 'AZNM', name: 'WECC Southwest', co2_lb_per_mwh: '740.8', ch4_lb_per_mwh: '0.041', n2o_lb_per_mwh: '0.006' },
  { region: 'CAMX', name: 'WECC California', co2_lb_per_mwh: '436.7', ch4_lb_per_mwh: '0.025', n2o_lb_per_mwh: '0.003' },
  { region: 'ERCT', name: 'ERCOT All', co2_lb_per_mwh: '738.0', ch4_lb_per_mwh: '0.043', n2o_lb_per_mwh: '0.006' },
  { region: 'FRCC', name: 'FRCC All', co2_lb_per_mwh: '801.9', ch4_lb_per_mwh: '0.042', n2o_lb_per_mwh: '0.005' },
  { region: 'HIMS', name: 'HICC Miscellaneous', co2_lb_per_mwh: '1122.1', ch4_lb_per_mwh: '0.146', n2o_lb_per_mwh: '0.022' },
  { region: 'HIOA', name: 'HICC Oahu', co2_lb_per_mwh: '1489.4', ch4_lb_per_mwh: '0.134', n2o_lb_per_mwh: '0.021' },
  { region: 'MROE', name: 'MRO East', co2_lb_per_mwh: '1402.0', ch4_lb_per_mwh: '0.116', n2o_lb_per_mwh: '0.017' },
  { region: 'MROW', name: 'MRO West', co2_lb_per_mwh: '920.0', ch4_lb_per_mwh: '0.097', n2o_lb_per_mwh: '0.014' },
  { region: 'NEWE', name: 'NPCC New England', co2_lb_per_mwh: '537.2', ch4_lb_per_mwh: '0.063', n2o_lb_per_mwh: '0.008' },
  { region: 'NWPP', name: 'WECC Northwest', co2_lb_per_mwh: '631.7', ch4_lb_per_mwh: '0.054', n2o_lb_per_mwh: '0.008' },
  { region: 'NYCW', name: 'NPCC NYC/Westchester', co2_lb_per_mwh: '974.7', ch4_lb_per_mwh: '0.025', n2o_lb_per_mwh: '0.003' },
  { region: 'NYLI', name: 'NPCC Long Island', co2_lb_per_mwh: '1180.7', ch4_lb_per_mwh: '0.140', n2o_lb_per_mwh: '0.018' },
  { region: 'NYUP', name: 'NPCC Upstate NY', co2_lb_per_mwh: '241.0', ch4_lb_per_mwh: '0.011', n2o_lb_per_mwh: '0.001' },
  { region: 'PRMS', name: 'Puerto Rico Miscellaneous', co2_lb_per_mwh: '1543.0', ch4_lb_per_mwh: '0.077', n2o_lb_per_mwh: '0.012' },
  { region: 'RFCE', name: 'RFC East', co2_lb_per_mwh: '594.7', ch4_lb_per_mwh: '0.036', n2o_lb_per_mwh: '0.005' },
  { region: 'RFCM', name: 'RFC Michigan', co2_lb_per_mwh: '962.1', ch4_lb_per_mwh: '0.082', n2o_lb_per_mwh: '0.011' },
  { region: 'RFCW', name: 'RFC West', co2_lb_per_mwh: '911.3', ch4_lb_per_mwh: '0.071', n2o_lb_per_mwh: '0.010' },
  { region: 'RMPA', name: 'WECC Rockies', co2_lb_per_mwh: '1036.0', ch4_lb_per_mwh: '0.090', n2o_lb_per_mwh: '0.013' },
  { region: 'SPNO', name: 'SPP North', co2_lb_per_mwh: '861.9', ch4_lb_per_mwh: '0.087', n2o_lb_per_mwh: '0.012' },
  { region: 'SPSO', name: 'SPP South', co2_lb_per_mwh: '891.1', ch4_lb_per_mwh: '0.055', n2o_lb_per_mwh: '0.008' },
  { region: 'SRMV', name: 'SERC Mississippi Valley', co2_lb_per_mwh: '739.4', ch4_lb_per_mwh: '0.032', n2o_lb_per_mwh: '0.004' },
  { region: 'SRMW', name: 'SERC Midwest', co2_lb_per_mwh: '1238.3', ch4_lb_per_mwh: '0.132', n2o_lb_per_mwh: '0.019' },
  { region: 'SRSO', name: 'SERC South', co2_lb_per_mwh: '840.9', ch4_lb_per_mwh: '0.055', n2o_lb_per_mwh: '0.008' },
  { region: 'SRTV', name: 'SERC Tennessee Valley', co2_lb_per_mwh: '895.7', ch4_lb_per_mwh: '0.079', n2o_lb_per_mwh: '0.011' },
  { region: 'SRVC', name: 'SERC Virginia/Carolina', co2_lb_per_mwh: '590.2', ch4_lb_per_mwh: '0.045', n2o_lb_per_mwh: '0.006' },
  { region: 'US', name: 'US Average', co2_lb_per_mwh: '771.5', ch4_lb_per_mwh: '0.057', n2o_lb_per_mwh: '0.008' },
]

export const EGRID_2023_SOURCE = `EPA eGRID2023 (January 2025), subregion total output emission rates, from ${EPA_HUB_2025.title}, Table 6`

/** Fuels and purchased steam or heat, per mmBtu, with heat contents for the units bills read in (EPA hub 2025, Tables 1 and 7). */
export const EPA_FUELS_2025: ReadonlyArray<{
  activity: 'naturalGas' | 'propane' | 'fuelOil2' | 'lpg' | 'steam' | 'heat'
  name: string
  scope: 1 | 2
  co2_kg_per_mmbtu: string
  ch4_g_per_mmbtu: string
  n2o_g_per_mmbtu: string
  /** mmBtu per unit a bill reads in, from the same table. */
  heat_content: Record<string, string>
  table: string
}> = [
  { activity: 'naturalGas', name: 'Natural Gas', scope: 1, co2_kg_per_mmbtu: '53.06', ch4_g_per_mmbtu: '1.0', n2o_g_per_mmbtu: '0.10', heat_content: { scf: '0.001026', ccf: '0.1026', Mcf: '1.026' }, table: 'Table 1' },
  { activity: 'propane', name: 'Propane', scope: 1, co2_kg_per_mmbtu: '62.87', ch4_g_per_mmbtu: '3.0', n2o_g_per_mmbtu: '0.60', heat_content: { gal: '0.091' }, table: 'Table 1' },
  { activity: 'lpg', name: 'Liquefied Petroleum Gases (LPG)', scope: 1, co2_kg_per_mmbtu: '61.71', ch4_g_per_mmbtu: '3.0', n2o_g_per_mmbtu: '0.60', heat_content: { gal: '0.092' }, table: 'Table 1' },
  { activity: 'fuelOil2', name: 'Distillate Fuel Oil No. 2', scope: 1, co2_kg_per_mmbtu: '73.96', ch4_g_per_mmbtu: '3.0', n2o_g_per_mmbtu: '0.60', heat_content: { gal: '0.138' }, table: 'Table 1' },
  { activity: 'steam', name: 'Steam and Heat (purchased)', scope: 2, co2_kg_per_mmbtu: '66.33', ch4_g_per_mmbtu: '1.250', n2o_g_per_mmbtu: '0.125', heat_content: {}, table: 'Table 7' },
  { activity: 'heat', name: 'Steam and Heat (purchased)', scope: 2, co2_kg_per_mmbtu: '66.33', ch4_g_per_mmbtu: '1.250', n2o_g_per_mmbtu: '0.125', heat_content: {}, table: 'Table 7' },
]

/** Units that convert by definition (no heat content needed): to kWh or to mmBtu. */
export const DEFINED_UNITS: Readonly<Record<string, { to: 'kWh' | 'MMBtu'; factor: string }>> = {
  kWh: { to: 'kWh', factor: '1' },
  MWh: { to: 'kWh', factor: '1000' },
  MMBtu: { to: 'MMBtu', factor: '1' },
  mmBtu: { to: 'MMBtu', factor: '1' },
  Dth: { to: 'MMBtu', factor: '1' },
  therm: { to: 'MMBtu', factor: '0.1' },
  kBtu: { to: 'MMBtu', factor: '0.001' },
}

/** kg CO2e per unit from kg of each gas per unit, at AR6 100-year values (combustion methane). */
export function co2e(gases: { co2: string | null; ch4: string | null; n2o: string | null }): Money {
  return money(gases.co2 ?? '0')!
    .plus(money(gases.ch4 ?? '0')!.times(money(GWP_AR6.ch4_combustion)!))
    .plus(money(gases.n2o ?? '0')!.times(money(GWP_AR6.n2o)!))
}

/** An eGRID row per kWh, kg of each gas. */
export function egridPerKwh(r: { co2_lb_per_mwh: string; ch4_lb_per_mwh: string; n2o_lb_per_mwh: string }) {
  const k = (lb: string) => money(lb)!.times(money(KG_PER_LB)!).div(1000)
  return { co2: k(r.co2_lb_per_mwh), ch4: k(r.ch4_lb_per_mwh), n2o: k(r.n2o_lb_per_mwh) }
}
