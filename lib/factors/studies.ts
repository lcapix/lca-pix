/**
 * Factors from published studies, for what USLCI has no data on (batteries, motors, circuit boards, copper, nylon...). Her
 * decision of 2026-12-30: a study's figure is an estimate until a supplier's own replaces it, so each is a stand-in (rule
 * proxy: the lowest of the four), says its range wherever its source is printed, and counts for climate change only.
 *
 * Every figure is a kilogram of CO2e for a kilogram of the thing, from the ground to the gate of its maker. `worked` says the
 * arithmetic where the source prints another unit; tests/lib/factors/studies.test.ts does each sum again. A range is what the
 * study itself gives, or what another published figure for the same thing says, named in `range`.
 *
 * Browser-safe: no server imports.
 */
import type { FactorValue } from '@/lib/model/types'

export interface Study {
  /** What it is a figure for, as the screen says it. */
  name: string
  value: string
  low: string
  high: string
  year: number
  /** Where it holds, 20 letters at most. */
  region: string
  /** Who published it, short enough to print beside every number. */
  cite: string
  url: string
  /** How the value was worked out, when the source does not print it per kilogram. */
  worked?: string
  /** Where the low and the high come from. */
  range: string
}

const UK = 'UK Government conversion factors 2026'
const UK_URL = 'https://www.gov.uk/government/publications/greenhouse-gas-reporting-conversion-factors-2026'
const DAI = 'https://www.mdpi.com/2313-0105/5/2/48'
const NUSS = 'https://doi.org/10.1371/journal.pone.0101298'
const PE = 'Plastics Europe eco-profile'
const pe = (id: string) => `https://plasticseurope.lca-data.com/datasetdetail/process.xhtml?uuid=${id}`
const OBD = 'Ökobaudat (German government)'
const obd = (id: string) => `https://www.oekobaudat.de/OEKOBAU.DAT/datasetdetail/process.xhtml?uuid=${id}`
const BAFA = 'the German federal CO2 factor sheet 2025 (BAFA)'
const GASES = 'its fossil carbon dioxide, methane and nitrous oxide at IPCC AR6 (1, 29.8 and 273)'

export const STUDIES = {
  battery_li: {
    name: 'lithium-ion battery pack', value: '10.38', low: '6.31', high: '15.1', year: 2019, region: 'US', cite: 'Dai et al. 2019, Batteries 5(2) 48', url: DAI,
    worked: '72.87 kg CO2e per kWh x 23.5 kWh / 165 kg',
    range: `low: ${UK}, lithium-ion batteries, 6.308. High: IVL 2019, 106 kg CO2e per kWh, at the same 143 Wh per kg`,
  },
  motor: {
    name: 'permanent-magnet electric motor', value: '9.56', low: '3.27', high: '10.8', year: 2026, region: 'Europe', cite: 'World Electric Vehicle Journal 2026, 17(5) 249', url: 'https://doi.org/10.3390/wevj17050249',
    range: `low: ${UK}, large electrical items, 3.267. High: EVS38 2025 (Nordelöf and Bongards), a 44.9 kg motor whose magnets, 170 kg, are 35% of its carbon`,
  },
  electronics: {
    name: 'finished electronics', value: '24.87', low: '5.65', high: '26.48', year: 2026, region: 'UK', cite: `${UK}, IT items`, url: UK_URL,
    range: `low: the same table's small electrical items, 5.648. High: Dai et al. 2019, electronic parts, 26.48`,
  },
  electrical: {
    name: 'small electrical item', value: '5.65', low: '3.27', high: '24.87', year: 2026, region: 'UK', cite: `${UK}, small electrical items`, url: UK_URL,
    range: `low: the same table's large electrical items, 3.267. High: its IT items, 24.865`,
  },
  cf_plastic: {
    name: 'plastic filled with 20% carbon fibre', value: '9.46', low: '6.37', high: '11.7', year: 2026, region: 'global', cite: 'worked out from Polymers 2026, 18(5) 660', url: 'https://doi.org/10.3390/polym18050660',
    worked: '0.2 kg of fibre x 29.0 + 0.574 for mixing (the study) + 0.8 kg of PET x 3.8616 (UK Government 2026)',
    range: 'low: the study\'s own mix, with recycled plastic at no burden, 6.37. High: the same sum with nylon 6 for the plastic',
  },
  copper: {
    name: 'copper', value: '3.08', low: '2.3', high: '5.0', year: 2019, region: 'US', cite: 'Dai et al. 2019, Batteries 5(2) 48, Table S3', url: DAI,
    range: 'low and high: ecoinvent, as cited in the same paper\'s Table 3, 2.3 to 5.0',
  },
  titanium: {
    name: 'titanium', value: '45.1', low: '32', high: '61.3', year: 2014, region: 'global', cite: 'Nuss and Eckelman 2014, PLoS ONE 9(7), Table S38', url: NUSS,
    range: 'the study\'s own range',
  },
  nylon: {
    name: 'nylon', value: '6.61', low: '6.48', high: '9', year: 2010, region: 'Europe', cite: `${PE}, nylon 6`, url: pe('c3a53e26-b87f-4d41-bffa-785fc0ca4935'),
    worked: GASES, range: `low: ${PE}, nylon 6.6. High: about 9, as cited in Aerospace 2026, 13(1) 10`,
  },
  polycarbonate: {
    name: 'polycarbonate', value: '3.41', low: '3.17', high: '3.41', year: 2016, region: 'Europe', cite: PE, url: pe('3fd14625-40ec-4341-aa1e-3cdbc8e0e8ac'),
    worked: GASES, range: `low: ${UK}, average plastics, 3.1705. High: the figure itself; no higher one was found`,
  },
  acetal: {
    name: 'acetal (POM)', value: '3.26', low: '3.17', high: '3.26', year: 2010, region: 'Europe', cite: PE, url: pe('e3b65970-3420-43e6-8265-131ef3485c27'),
    worked: GASES, range: `low: ${UK}, average plastics, 3.1705. High: the figure itself; no higher one was found`,
  },
  plastic: {
    name: 'plastic of a kind not stated', value: '3.17', low: '2.58', high: '4.37', year: 2026, region: 'UK', cite: `${UK}, average plastics`, url: UK_URL,
    range: 'low and high: the same table\'s polypropylene, 2.5753, and polystyrene, 4.3744',
  },
  pcb: {
    name: 'circuit board with its parts on', value: '185', low: '30', high: '317', year: 2015, region: 'Japan', cite: 'JEMA, Journal of LCA Japan 11(4) 366', url: 'https://doi.org/10.3370/lca.11.366',
    range: 'low: the same study, boards with passive parts only. High: Aerospace 2026, 13(1) 10, a surface-mount board, 10.41 kg CO2e over the 0.03288 kg it weighs',
  },
  cable: {
    name: 'copper cable or wire with a PVC jacket', value: '4.77', low: '3.82', high: '8.72', year: 2024, region: 'Germany', cite: `${OBD}, cable, 1 wire`, url: obd('918941ea-34b2-46d2-9606-65c9fe76dc91'),
    worked: '0.0953391 kg CO2e a metre / 0.02 kg a metre',
    range: 'low: the same database, 3 wires, 0.462212 / 0.121 kg a metre. High: Baldassari N1VV-K 1x35 EPD 2023, 3519.41 / 403.69 kg a kilometre',
  },
  silicone: {
    name: 'silicone rubber', value: '8.26', low: '6.58', high: '9.55', year: 2023, region: 'Germany', cite: `${OBD}, silicone profile`, url: obd('7091bebb-3c82-4b48-991d-08be78992f57'),
    range: 'low: Silicon-Chemistry Carbon Balance (silicones.eu), silicone rubber, 6.58. High: the same database, silicone sealant, 9.5476',
  },
  acrylic: {
    name: 'acrylic (PMMA) sheet', value: '5.35', low: '4.17', high: '7.72', year: 2023, region: 'Germany', cite: `${OBD}, cast PMMA board`, url: obd('f7646e58-4d38-4bc0-b908-e4207c9f2a89'),
    worked: '6370.453 kg CO2e a cubic metre / 1190 kg a cubic metre',
    range: 'low: Plexiglas extruded sheet, its maker\'s own declaration, 4.17. High: NUDEC PMMA Clear EPD S-P-05919, 9190 / 1190 kg a cubic metre',
  },
  ptfe: {
    name: 'PTFE', value: '21.4', low: '21.4', high: '141.2', year: 2023, region: 'Germany', cite: `${OBD}, PTFE foil`, url: obd('7bb20bbf-173c-4d5b-9638-177ff4014789'),
    range: `low: the figure itself; no lower one was found. High: ${BAFA}, 141.2. The two are far apart: ask the supplier`,
  },
  polyurethane: {
    name: 'polyurethane', value: '4.27', low: '2.95', high: '5.87', year: 2023, region: 'Germany', cite: `${OBD}, polyurethane elastomer tape`, url: obd('72b45474-39fa-4723-8069-a58eda55f014'),
    range: 'low: EUROPUR flexible foam eco-profile, 2.95. High: the same database, rigid foam, 176.048 / 30 kg a cubic metre',
  },
  plywood: {
    name: 'plywood', value: '0.41', low: '0.25', high: '0.45', year: 2023, region: 'Germany', cite: `Thünen Institute average, on ${OBD}`, url: obd('1c01243d-fd22-4655-bfaf-484dc024d620'),
    worked: '334.004 kg CO2e (fossil) a cubic metre / 823.93 kg a cubic metre; the carbon the wood holds is not taken off',
    range: 'low: Roseburg softwood plywood EPD, 121 / 484 kg a cubic metre. High: Canadian Wood Council EPD 855, 226 / 500',
  },
  epp: {
    name: 'expanded polypropylene foam', value: '2.35', low: '1.88', high: '3.48', year: 2023, region: 'Germany', cite: `Kunststoffwerk Katzbach EPD, on ${OBD}`, url: obd('673b7b69-7e6b-4361-bf14-f3001e42ca7e'),
    range: `one maker's figure. Low: ${BAFA}, solid polypropylene, 1.88. High: polystyrene foam, Ökobaudat, 86.929 / 25 kg a cubic metre`,
  },
  rubber: {
    name: 'synthetic rubber', value: '4.31', low: '2.53', high: '6.24', year: 2023, region: 'Germany', cite: `${OBD}, EPDM profile`, url: obd('432e4b39-301e-4154-ac8a-ac635d6c36ad'),
    range: 'low: SEALABLE EPDM gasket EPD S-P-13427, 2.53. High: the same database, chloroprene rubber, 6.2376',
  },
  glass: {
    name: 'glass', value: '1.4', low: '0.82', high: '1.4', year: 2026, region: 'UK', cite: `${UK}, glass`, url: UK_URL,
    range: 'low: the same table\'s glass from recycled glass, 0.8232. High: the figure itself; no higher one was found',
  },
  oil: {
    name: 'mineral oil', value: '1.4', low: '0.68', high: '1.4', year: 2026, region: 'UK', cite: `${UK}, mineral oil`, url: UK_URL,
    range: 'low: the same table\'s oil from used oil, 0.676. High: the figure itself; no higher one was found',
  },
  brass: {
    name: 'brass', value: '2.855', low: '1.06', high: '5.69', year: 2024, region: 'global', cite: 'International Copper Association LCA, flat-rolled brass', url: 'https://internationalcopper.org/wp-content/uploads/2024/08/ICA-Semi-Cathodes-FINAL.pdf',
    range: `low: the same study, brass rod, mostly from scrap, 1.061. High: ${BAFA}, 5.69`,
  },
} satisfies Record<string, Study>

export type StudyKey = keyof typeof STUDIES
export const isStudy = (k: string): k is StudyKey => Object.hasOwn(STUDIES, k)

const SAID = /^Estimate, ([\d.]+) \(([\d.]+) to ([\d.]+)\) kg CO2e per kg: /

/** A study's figure as an item's factor. Its source line opens with the estimate and its range, so both show wherever it does. */
export function factorOfStudy(key: StudyKey): FactorValue {
  const s: Study = STUDIES[key]
  return {
    value: s.value, perUnit: 'kg', rule: 'proxy', region: s.region,
    source: { label: `Estimate, ${s.value} (${s.low} to ${s.high}) kg CO2e per kg: ${s.name}, ${s.cite}`, url: s.url, year: s.year, kind: 'published' },
  }
}

/** The range a factor in force carries, read back from its own source line: a figure revised here later never changes one in use. */
export function rangeOf(f: Pick<FactorValue, 'source'> | null | undefined): { value: string; low: string; high: string } | null {
  const m = SAID.exec(f?.source?.label ?? '')
  return m ? { value: m[1], low: m[2], high: m[3] } : null
}
