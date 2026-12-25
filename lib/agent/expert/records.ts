/**
 * What the plant's records do not hold, and what each missing record would unlock (V2 sprint T7). Asked by rule from the
 * facts, never by a model: a model may only point to one of these. The order is what unlocks most first.
 */
import { chemical, sameChemical } from './chemicals'
import { energyOf, isWhole, type PlantFacts } from './facts'
import { tradeOf } from './past'

export interface Ask {
  /** Its label on the list sent (R1, R2, ...). */
  id: string
  code: RecordCode
  /** The record, in a few words. */
  record: string
  /** What it would unlock. */
  unlocks: string
  /** Where in the app it goes. */
  where: 'records' | 'site' | 'library' | 'products'
}

const LIST = {
  electricity_bills: ['A year of electricity bills', 'It puts $ and carbon on every change that saves electricity.', 'records'],
  billed_quantity: ['Bills that say how much was used', 'Without the kWh or MMBtu, no share, no $ and no carbon can be worked.', 'records'],
  billed_cost: ['Bills that say what the energy cost', 'It puts $ on every change: the use is known, its price is not.', 'records'],
  missing_months: ['The months of energy bills that are missing', 'Savings are worked on a whole year, and the bills on record do not cover one.', 'records'],
  fuel_bills: ['A year of gas or other fuel bills', 'A step here burns fuel. The bills put $ and carbon on every change that saves heat.', 'records'],
  grid_region: ['Your site\'s grid region', 'It gives the carbon of each kWh saved.', 'site'],
  industry: ['Your site\'s industry code (NAICS)', 'It ranks the changes by what plants in the same trade were told.', 'site'],
  waste_density: ['How heavy a gallon of your waste is', 'It gives the weight thrown away, and with it the $ and carbon of using the chemical again.', 'records'],
  hauler_invoices: ['The waste hauler\'s invoices', 'They give the $ you pay to have the chemical taken away, and the carbon worked from it.', 'records'],
  chemical_purchases: ['What you pay for that chemical new', 'It adds what using the chemical again would save on buying it.', 'records'],
  chemical_price: ['The price and amount on that chemical\'s purchases', 'They give the $ saved by not buying it again.', 'records'],
  chemical_factor: ['A carbon factor for that chemical', 'It gives the carbon saved by not buying it again.', 'library'],
  recovery_share: ['How much of that chemical can be used again', 'No published figure is held for it. A test or your supplier\'s figure puts $ and carbon on its reuse.', 'records'],
  waste_manifests: ['Your waste manifests', 'A waste hauler was paid, but nothing says what was thrown away or how much.', 'records'],
  demand_lines: ['Electricity bills that show demand (kW)', 'They put $ on changes that lower your peak demand.', 'records'],
  routing: ['Your steps and how long each takes', 'It shows which step a change belongs to.', 'products'],
  asset_list: ['A list of your machines', 'It shows which machine a change is for.', 'records'],
  machine_power: ['The power (kW) of your machines', 'It shows how much of the electricity each machine takes.', 'records'],
  machine_hours: ['The hours your machines run', 'Power and hours together give each machine\'s electricity.', 'records'],
  units_made: ['A count of what you made', 'It turns each saving into cost and carbon per unit made.', 'records'],
} as const satisfies Record<string, readonly [string, string, Ask['where']]>
export type RecordCode = keyof typeof LIST
export const RECORD_CODES = Object.keys(LIST) as RecordCode[]

const missing = (f: PlantFacts): Record<RecordCode, boolean> => {
  const power = energyOf(f, 'electricity'), gas = energyOf(f, 'naturalGas'), other = energyOf(f, 'otherFuel')
  const known = f.energy.filter((e) => e.quantity != null || e.cost != null)
  const matches = f.thrownAway.map((t) => ({ t, b: f.bought.find((b) => b.chemical === t.chemical) ?? f.bought.find((b) => sameChemical(b.chemical, t.chemical)) ?? null }))
  return {
    electricity_bills: !power,
    billed_quantity: known.some((e) => e.quantity == null),
    billed_cost: known.some((e) => e.cost == null),
    missing_months: known.some((e) => !isWhole(e)),
    fuel_bills: f.burnsFuel && !gas && !other,
    grid_region: !f.hasRegion,
    industry: tradeOf(f.naics) == null,
    waste_density: !!f.densityAsked || f.thrownAway.some((t) => t.kg == null && !!t.needsDensity),
    hauler_invoices: f.thrownAway.some((t) => t.paid == null && !t.billed),
    chemical_purchases: matches.some(({ b }) => !b),
    chemical_price: matches.some(({ b }) => b && (b.paid == null || b.kg == null)),
    chemical_factor: matches.some(({ b }) => b && b.kgPerKg == null),
    recovery_share: f.thrownAway.some((t) => chemical(t.chemical).group !== 'solvent'),
    waste_manifests: f.haulerWithNoManifest,
    demand_lines: !!power && power.quantity != null && !power.demand,
    routing: !f.steps.length,
    asset_list: !f.machines.count,
    machine_power: f.machines.count > 0 && f.machines.withPower < f.machines.count,
    machine_hours: f.machines.withPower > 0 && f.machines.withHours < f.machines.withPower,
    units_made: !f.countsMade,
  }
}

export const recordCode = (c: RecordCode) => `record:${c}`
/** Every record the plant's year lacks, the one that unlocks most first. */
export function recordsToAsk(f: PlantFacts): Ask[] {
  const m = missing(f)
  return RECORD_CODES.filter((c) => m[c]).map((code, i) => ({ id: `R${i + 1}`, code, record: LIST[code][0], unlocks: LIST[code][1], where: LIST[code][2] }))
}
export const recordSaid = (c: RecordCode) => ({ record: LIST[c][0] as string, unlocks: LIST[c][1] as string, where: LIST[c][2] as Ask['where'] })
