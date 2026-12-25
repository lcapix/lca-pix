/**
 * Travel, commuting and freight (sprint V2, T4, C1): kg CO2e by distance, from EPA's GHG Emission Factors Hub 2025,
 * Table 8 (freight, scope 3 categories 4 and 9) and Table 10 (travel and commuting, categories 6 and 7). Each gas apart,
 * put together at the app's own AR6 values (lib/carbon/factors.ts), never the hub's AR5 ones. Fuel burned on the way
 * only: the hub says its factors leave out making the fuel.
 */
import { grouped } from '@/lib/ui/format'
import { GWP_AR6 } from './factors'
import { money, type Money } from '@/lib/exact-money'

export const HUB = { name: 'EPA GHG Emission Factors Hub, January 2025', url: 'https://www.epa.gov/system/files/documents/2025-01/ghg-emission-factors-hub-2025.pdf' }

export const TRIP_MODES = ['car', 'light_truck', 'motorcycle', 'rail_northeast', 'rail_other', 'rail', 'commuter_rail', 'transit_rail', 'bus', 'air'] as const
export const FREIGHT_MODES = ['truck', 'rail', 'waterborne', 'air'] as const
export type TripMode = (typeof TRIP_MODES)[number]
export type FreightMode = (typeof FREIGHT_MODES)[number]
export const MODE_WORDS: Record<string, string> = {
  car: 'car', light_truck: 'pickup, van or SUV', motorcycle: 'motorcycle', rail_northeast: 'train (Boston to Washington)', rail_other: 'train (other routes)', rail: 'train',
  commuter_rail: 'commuter train', transit_rail: 'subway or tram', bus: 'bus', air: 'plane', truck: 'truck', waterborne: 'ship or barge',
}

/** kg CO2, g CH4, g N2O per mile (a vehicle's for road, a passenger's otherwise), or per short ton-mile. */
type F = { per: 'vehicle-mile' | 'passenger-mile' | 'short ton-mile'; co2: string; ch4: string; n2o: string; row: string }
const trip = (row: string, co2: string, ch4: string, n2o: string, per: F['per'] = 'passenger-mile'): F => ({ per, co2, ch4, n2o, row })
const TRIP: Record<Exclude<TripMode, 'air'>, F> = {
  car: trip('Passenger Car', '0.297', '0.0059', '0.0053', 'vehicle-mile'),
  light_truck: trip('Light-Duty Truck', '0.394', '0.0109', '0.0088', 'vehicle-mile'),
  motorcycle: trip('Motorcycle', '0.368', '0.0888', '0.0188', 'vehicle-mile'),
  rail_northeast: trip('Intercity Rail - Northeast Corridor', '0.023', '0.0010', '0.0001'),
  rail_other: trip('Intercity Rail - Other Routes', '0.149', '0.0120', '0.0040'),
  rail: trip('Intercity Rail - National Average', '0.096', '0.0080', '0.0020'),
  commuter_rail: trip('Commuter Rail', '0.133', '0.0105', '0.0026'),
  transit_rail: trip('Transit Rail', '0.093', '0.0075', '0.0010'),
  bus: trip('Bus', '0.066', '0.0046', '0.0019'),
}
const AIR = {
  short: trip('Air Travel - Short Haul (under 300 miles)', '0.207', '0.0064', '0.0066'),
  medium: trip('Air Travel - Medium Haul (300 to 2,300 miles)', '0.129', '0.0006', '0.0041'),
  long: trip('Air Travel - Long Haul (2,300 miles or more)', '0.163', '0.0006', '0.0052'),
}
const ton = (row: string, co2: string, ch4: string, n2o: string): F => ({ per: 'short ton-mile', co2, ch4, n2o, row })
const FREIGHT: Record<FreightMode, F> = {
  truck: ton('Medium- and Heavy-Duty Truck', '0.186', '0.0016', '0.0054'),
  rail: ton('Rail', '0.021', '0.0016', '0.0005'),
  waterborne: ton('Waterborne Craft', '0.077', '0.0310', '0.0020'),
  air: ton('Aircraft', '1.086', '0', '0.0334'),
}

const D = (x: string) => money(x)!
/** 1 mile = 1.609344 km; 1 short ton = 2,000 lb = 907.18474 kg. */
const MILES = (distance: string, unit: 'mile' | 'km') => (unit === 'mile' ? D(distance) : D(distance).div('1.609344'))
const SHORT_TONS: Record<string, (q: Money) => Money> = {
  lb: (q) => q.div(2000), kg: (q) => q.div('907.18474'), 'short ton': (q) => q, tonne: (q) => q.times(1000).div('907.18474'),
}
const perUnit = (f: F): Money => D(f.co2).plus(D(f.ch4).div(1000).times(GWP_AR6.ch4_combustion)).plus(D(f.n2o).div(1000).times(GWP_AR6.n2o))
const show = (m: Money, dp = 6) => grouped(m.toDecimalPlaces(dp).toFixed())

export interface TransportCarbon { kg: Money; amount: Money; per: F['per']; factor: Money; row: string; said: string }

export function tripCarbon(x: { mode: string; distance: string; unit: 'mile' | 'km'; times: number }): TransportCarbon {
  const miles = MILES(x.distance, x.unit)
  const f = x.mode === 'air' ? (miles.lt(300) ? AIR.short : miles.lt(2300) ? AIR.medium : AIR.long) : TRIP[x.mode as keyof typeof TRIP]
  if (!f) throw new Error(`no travel factor for ${x.mode}`)
  const amount = miles.times(x.times), factor = perUnit(f), kg = amount.times(factor)
  return { kg, amount, per: f.per, factor, row: f.row, said: `${grouped(String(x.distance))} ${x.unit === 'mile' ? 'miles' : 'km'}${x.times === 1 ? '' : ` x ${x.times}`} x ${show(factor, 7)} kg a ${f.per} (${f.row}, ${HUB.name}) = ${show(kg, 3)} kg CO2e` }
}

export function freightCarbon(x: { mode: string; distance: string; unit: 'mile' | 'km'; quantity: string; quantityUnit: string }): TransportCarbon {
  const f = FREIGHT[x.mode as FreightMode], tons = SHORT_TONS[x.quantityUnit]
  if (!f) throw new Error(`no freight factor for ${x.mode}`)
  if (!tons) throw new Error(`a weight in lb, kg, short tons or tonnes, not ${x.quantityUnit}`)
  const amount = tons(D(x.quantity)).times(MILES(x.distance, x.unit)), factor = perUnit(f), kg = amount.times(factor)
  return { kg, amount, per: f.per, factor, row: f.row, said: `${grouped(String(x.quantity))} ${x.quantityUnit} x ${grouped(String(x.distance))} ${x.unit === 'mile' ? 'miles' : 'km'} = ${show(amount, 3)} short ton-miles x ${show(factor, 7)} kg (${f.row}, ${HUB.name}) = ${show(kg, 3)} kg CO2e` }
}
