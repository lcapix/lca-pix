/** Made-up plants for the expert's tests. Every figure here is invented and says nothing about a real plant. */
import type { PlantFacts } from '@/lib/agent/expert/facts'

/** A plant with nothing missing: 2,000,000 kWh for $160,000, 10,000 MMBtu of gas for $90,000, solvent bought and thrown away. */
export const complete = (): PlantFacts => ({
  year: 2024, currency: 'USD', naics: '332710', hasRegion: true,
  energy: [
    { service: 'electricity', quantity: '2000000', unit: 'kWh', cost: '160000', demand: { quantity: '5000', cost: '60000' }, days: 366, factor: { kgPerUnit: '0.4', unit: 'kWh', source: 'made-up grid' }, cites: [{ documentId: 1, row: 'row 2' }] },
    { service: 'naturalGas', quantity: '10000', unit: 'MMBtu', cost: '90000', demand: null, days: 366, factor: { kgPerUnit: '53', unit: 'MMBtu', source: 'made-up gas' }, cites: [{ documentId: 2, row: 'row 2' }] },
  ],
  countsMade: true, steps: [{ kind: 'machining', hours: '4000', kwh: '900000' }, { kind: 'drying or baking', hours: '1500', kwh: null }], burnsFuel: true,
  machines: { count: 3, withPower: 3, withHours: 3 },
  thrownAway: [{ key: 'UN1268', chemical: 'petroleum_solvent', kg: '1000', paid: '4000.00', kgPerKg: '5', factorSource: 'made-up waste factor', recoveredElsewhere: false, simulated: true, cites: [{ documentId: 3, row: 'line 1' }] }],
  bought: [{ chemical: 'petroleum_solvent', name: 'Mineral spirits', kg: '1500', paid: '4500.00', kgPerKg: '2', factorSource: 'made-up solvent factor', cites: [{ documentId: 4, row: 'row 9' }] }],
  haulerWithNoManifest: false, inPlan: [], turnedDown: [],
})

const power = (f: PlantFacts) => f.energy.find((e) => e.service === 'electricity')!
/** The 20 plants of tests/answers/expert/missing-records.json, by their number: the complete plant with one record gone. */
export const LACKING: Record<number, (f: PlantFacts) => void> = {
  1: (f) => { f.energy = f.energy.filter((e) => e.service !== 'electricity') },
  2: (f) => { f.energy = f.energy.filter((e) => e.service !== 'naturalGas') },
  3: (f) => { power(f).days = 245 },
  4: (f) => { power(f).quantity = null; power(f).unit = null },
  5: (f) => { power(f).cost = null },
  6: (f) => { power(f).demand = null },
  7: (f) => { f.naics = null },
  8: (f) => { f.hasRegion = false; power(f).factor = { reason: 'the site has no grid region' } },
  9: (f) => { f.countsMade = false },
  10: (f) => { f.steps = [] },
  11: (f) => { f.machines = { count: 0, withPower: 0, withHours: 0 } },
  12: (f) => { f.machines = { count: 3, withPower: 0, withHours: 0 } },
  13: (f) => { f.machines = { count: 3, withPower: 3, withHours: 0 } },
  14: (f) => { f.thrownAway = []; f.haulerWithNoManifest = true },
  15: (f) => { f.thrownAway[0].paid = null; f.thrownAway[0].kgPerKg = null },
  16: (f) => { f.thrownAway[0].kg = null; f.thrownAway[0].needsDensity = true; f.thrownAway[0].kgPerKg = null },
  17: (f) => { f.bought = [] },
  18: (f) => { f.bought[0].paid = null },
  19: (f) => { f.bought[0].kgPerKg = null },
  20: (f) => { f.thrownAway[0].chemical = 'sulfuric_acid'; f.bought[0].chemical = 'sulfuric_acid' },
}
