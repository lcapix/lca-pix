// The Green-e 2025 Residual Mix Emissions Rates (2023 data), the market-based
// scope 2 rate for electricity no contract or certificate covers (GHG Protocol
// Scope 2 Guidance, Table 6.3). Center for Resource Solutions, released
// 2026-01-29, https://resource-solutions.org/2025-residual-mix/, saved by
// Shreya as ~/lca/corpus/green-e/2025 Residual Mix _ CRS.html (sha256
// df707cef81fab45c96a7c943ed5fa2f6dbaaa713f139ca4ac9a42a1c1261a6c8). Each
// rate is the column "Adjusted System Mix (lbs / MWh) (12-month vintage)"
// (the system mix with voluntary renewable claims taken out), as published.
// CO2 only: Green-e publishes no CH4 or N2O residual rates.

export const GREEN_E_2025 = {
  title: 'Green-e 2025 Residual Mix Emissions Rates (2023 data), Adjusted System Mix (12-month vintage)',
  url: 'https://resource-solutions.org/2025-residual-mix/',
  /** The data year the rates describe; used from its first day, as eGRID2023 is. */
  valid_from: '2023-01-01',
} as const

/** The 27 eGRID subregions' residual mix, lb CO2 per MWh. */
export const GREEN_E_2025_RESIDUAL: ReadonlyArray<{ region: string; co2_lb_per_mwh: string }> = [
  { region: 'AKGD', co2_lb_per_mwh: '914.6413586' },
  { region: 'AKMS', co2_lb_per_mwh: '532.7287751' },
  { region: 'AZNM', co2_lb_per_mwh: '707.7328763' },
  { region: 'CAMX', co2_lb_per_mwh: '434.2188489' },
  { region: 'ERCT', co2_lb_per_mwh: '823.8111702' },
  { region: 'FRCC', co2_lb_per_mwh: '801.2358505' },
  { region: 'HIMS', co2_lb_per_mwh: '1133.294113' },
  { region: 'HIOA', co2_lb_per_mwh: '1498.94716' },
  { region: 'MROE', co2_lb_per_mwh: '1405.429311' },
  { region: 'MROW', co2_lb_per_mwh: '977.8804858' },
  { region: 'NEWE', co2_lb_per_mwh: '543.2319202' },
  { region: 'NWPP', co2_lb_per_mwh: '656.5346459' },
  { region: 'NYCW', co2_lb_per_mwh: '865.7438474' },
  { region: 'NYLI', co2_lb_per_mwh: '1189.33315' },
  { region: 'NYUP', co2_lb_per_mwh: '242.7997119' },
  { region: 'PRMS', co2_lb_per_mwh: '1548.53042' },
  { region: 'RFCE', co2_lb_per_mwh: '599.2376521' },
  { region: 'RFCM', co2_lb_per_mwh: '988.6575128' },
  { region: 'RFCW', co2_lb_per_mwh: '917.7836884' },
  { region: 'RMPA', co2_lb_per_mwh: '1065.862366' },
  { region: 'SPNO', co2_lb_per_mwh: '1016.819182' },
  { region: 'SPSO', co2_lb_per_mwh: '1020.77061' },
  { region: 'SRMV', co2_lb_per_mwh: '744.9573566' },
  { region: 'SRMW', co2_lb_per_mwh: '1287.869423' },
  { region: 'SRSO', co2_lb_per_mwh: '855.1031963' },
  { region: 'SRTV', co2_lb_per_mwh: '903.7201505' },
  { region: 'SRVC', co2_lb_per_mwh: '601.8887958' },
]
