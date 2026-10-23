// The reference factors (lib/carbon/factors.ts) as EPA's GHG Emission Factors
// Hub (January 15, 2025) prints them, combined at IPCC AR6 100-year values as
// the GHG Protocol tabulates them (combustion methane at the non-fossil 27.0;
// N2O 273), checked by hand.
import { describe, expect, it } from 'vitest'
import { co2e, EGRID_2023, egridPerKwh, EPA_FUELS_2025, GWP_AR6 } from '@/lib/carbon/factors'
import { money } from '@/lib/exact-money'

describe('AR6 100-year values (GHG Protocol, v2.0, 2024-08-07)', () => {
  it('CO2 1, methane 27.0 from combustion (29.8 fossil, not used for combustion), N2O 273', () => {
    expect([GWP_AR6.co2, GWP_AR6.ch4_combustion, GWP_AR6.ch4_fossil, GWP_AR6.n2o]).toEqual(['1', '27.0', '29.8', '273'])
  })
})

describe('natural gas (hub Table 1): 53.06 kg CO2, 1.0 g CH4, 0.10 g N2O per mmBtu', () => {
  it('53.06 + 0.001 x 27.0 + 0.0001 x 273 = 53.1143 kg CO2e per mmBtu', () => {
    const g = EPA_FUELS_2025.find((f) => f.activity === 'naturalGas')!
    const per = co2e({ co2: g.co2_kg_per_mmbtu, ch4: money(g.ch4_g_per_mmbtu)!.div(1000).toString(), n2o: money(g.n2o_g_per_mmbtu)!.div(1000).toString() })
    expect(per.toString()).toBe('53.1143')
    expect(g.heat_content).toEqual({ scf: '0.001026', ccf: '0.1026', Mcf: '1.026' })
  })
})

describe('eGRID2023 (hub Table 6)', () => {
  it('27 subregions and the US average', () => {
    expect(EGRID_2023).toHaveLength(28)
    expect(EGRID_2023.find((r) => r.region === 'US')).toMatchObject({ co2_lb_per_mwh: '771.5', ch4_lb_per_mwh: '0.057', n2o_lb_per_mwh: '0.008' })
  })
  it('RFC West: 911.3 lb CO2, 0.071 lb CH4, 0.010 lb N2O per MWh is 915.947 lb CO2e, 0.4154665705 kg per kWh', () => {
    const rfcw = EGRID_2023.find((r) => r.region === 'RFCW')!
    const g = egridPerKwh(rfcw)
    const per = co2e({ co2: g.co2.toString(), ch4: g.ch4.toString(), n2o: g.n2o.toString() })
    expect(per.toDecimalPlaces(10).toString()).toBe('0.4154665705')
    // In pounds per MWh: 911.3 + 0.071 x 27.0 + 0.010 x 273.
    expect(money('911.3')!.plus(money('0.071')!.times(27)).plus(money('0.010')!.times(273)).toString()).toBe('915.947')
  })
})
