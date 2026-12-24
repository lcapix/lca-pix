/**
 * What treating a waste material emits, from EPA's GHG Emission Factors Hub 2025, Table 9 (a US government work, public
 * domain): metric tons CO2e a short ton, as printed, for recycling, landfill and burning; null where EPA prints NA.
 * The table leaves out what recycling or burning may avoid elsewhere, and uses AR4 warming potentials.
 * File: https://www.epa.gov/system/files/other-files/2025-01/ghg-emission-factors-hub-2025.xlsx
 * sha256 43afb91d79b2ae765b3a447549d9e1021a144a407cec5eb804be9fcf69a668a7
 */
import Decimal from 'decimal.js'

export const EPA_WASTE_SOURCE = 'EPA GHG Emission Factors Hub 2025, Table 9'
export const EPA_WASTE_URL = 'https://www.epa.gov/system/files/other-files/2025-01/ghg-emission-factors-hub-2025.xlsx'

/** Material, recycled, landfilled, burned. */
export const EPA_WASTE: ReadonlyArray<readonly [string, string | null, string | null, string | null]> = [
  ['Aluminum Cans', '0.06', '0.02', '0.01'],
  ['Aluminum Ingot', '0.04', '0.02', '0.01'],
  ['Steel Cans', '0.32', '0.02', '0.01'],
  ['Copper Wire', '0.18', '0.02', '0.01'],
  ['Glass', '0.05', '0.02', '0.01'],
  ['HDPE', '0.21', '0.02', '2.8'],
  ['LDPE', null, '0.02', '2.8'],
  ['PET', '0.23', '0.02', '2.05'],
  ['LLDPE', null, '0.02', '2.8'],
  ['PP', '0.2', '0.02', '2.8'],
  ['PS', null, '0.02', '3.02'],
  ['PVC', null, '0.02', '1.26'],
  ['PLA', null, '0.02', '0.01'],
  ['Corrugated Containers', '0.11', '1', '0.05'],
  ['Magazines/Third-class mail', '0.02', '0.46', '0.05'],
  ['Newspaper', '0.02', '0.39', '0.05'],
  ['Office Paper', '0.02', '1.41', '0.05'],
  ['Phonebooks', '0.04', '0.39', '0.05'],
  ['Textbooks', '0.04', '1.41', '0.05'],
  ['Dimensional Lumber', null, '0.17', '0.05'],
  ['Medium-density Fiberboard', null, '0.07', '0.05'],
  ['Food Waste (non-meat)', null, '0.67', '0.05'],
  ['Food Waste (meat only)', null, '0.69', '0.05'],
  ['Beef', null, '0.64', '0.05'],
  ['Poultry', null, '0.73', '0.05'],
  ['Grains', null, '2.06', '0.05'],
  ['Bread', null, '1.49', '0.05'],
  ['Fruits and Vegetables', null, '0.28', '0.05'],
  ['Dairy Products', null, '0.72', '0.05'],
  ['Yard Trimmings', null, '0.36', '0.05'],
  ['Grass', null, '0.28', '0.05'],
  ['Leaves', null, '0.28', '0.05'],
  ['Branches', null, '0.58', '0.05'],
  ['Mixed Paper (general)', '0.07', '0.89', '0.05'],
  ['Mixed Paper (primarily residential)', '0.07', '0.86', '0.05'],
  ['Mixed Paper (primarily from offices)', '0.03', '0.84', '0.05'],
  ['Mixed Metals', '0.23', '0.02', '0.01'],
  ['Mixed Plastics', '0.22', '0.02', '2.34'],
  ['Mixed Recyclables', '0.09', '0.75', '0.11'],
  ['Food Waste', null, '0.68', '0.05'],
  ['Mixed Organics', null, '0.54', '0.05'],
  ['Mixed MSW', null, '0.58', '0.43'],
  ['Carpet', null, '0.02', '1.68'],
  ['Desktop CPUs', '0.01', '0.02', '0.4'],
  ['Portable Electronic Devices', '0.02', '0.02', '0.89'],
  ['Flat-panel Displays', '0.02', '0.02', '0.74'],
  ['CRT Displays', null, '0.02', '0.64'],
  ['Electronic Peripherals', '0.05', '0.02', '2.23'],
  ['Hard-copy Devices', '0.01', '0.02', '1.92'],
  ['Mixed Electronics', '0.02', '0.02', '0.96'],
  ['Clay Bricks', null, '0.02', null],
  ['Concrete', '0.01', '0.02', null],
  ['Fly Ash', '0.01', '0.02', null],
  ['Tires', '0.1', '0.02', '2.21'],
  ['Asphalt Concrete', '0.003521', '0.02', null],
  ['Asphalt Shingles', '0.03', '0.02', '0.7'],
  ['Drywall', null, '0.02', null],
  ['Fiberglass Insulation', '0.05', '0.02', null],
  ['Structural Steel', '0.04', '0.02', null],
  ['Vinyl Flooring', null, '0.02', '0.29'],
  ['Wood Flooring', null, '0.18', '0.08'],
]

/** Metric tons a short ton as kg a kg, to nine places: x 1000 / 907.18474. */
export const perKg = (v: string | null): string | null => (v == null ? null : new Decimal(v).times(1000).div('907.18474').toDecimalPlaces(9).toFixed())
