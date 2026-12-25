// The expert's engine (V2 sprint T7): the list of changes, chemical reuse and the records it asks for, against the hand
// answers committed before it (tests/answers/expert, worked by a script that shares no code with the app).
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { chemicalIn } from '@/lib/agent/expert/chemicals'
import { possibleChanges, topTen } from '@/lib/agent/expert/changes'
import type { PlantFacts } from '@/lib/agent/expert/facts'
import { PAST } from '@/lib/agent/expert/past'
import { recordsToAsk } from '@/lib/agent/expert/records'
import { ASK_AN_ENGINEER, reuseOf } from '@/lib/agent/expert/reuse'
import { complete, LACKING } from './plants'

const answers = (f: string) => JSON.parse(readFileSync(path.join(process.cwd(), 'tests/answers/expert', f), 'utf8'))
const HAND = answers('hand.json')
const kg3 = (x: string | null) => Number(x).toFixed(3)

/** CC0015's year as its DOE record gives it, with its simulated solvent waste. */
const cc0015 = (): PlantFacts => ({
  ...complete(), year: 2023, naics: '332999',
  energy: [
    { service: 'electricity', quantity: '1925687', unit: 'kWh', cost: '140048.17', demand: null, days: 365, factor: { reason: 'not read here' }, cites: [] },
    { service: 'naturalGas', quantity: '8327', unit: 'MMBtu', cost: '102130', demand: null, days: 365, factor: { reason: 'not read here' }, cites: [] },
  ],
  thrownAway: [{ key: 'UN1268', chemical: 'petroleum_solvent', kg: '5521.4016281424', paid: '51030.00', kgPerKg: '8.770287241957', factorSource: 'EPA supply chain', recoveredElsewhere: true, simulated: true, cites: [] }],
  bought: [],
})

describe('what past plants were told', () => {
  it('is learned from fiscal years 2010 to 2021 only, from the public workbook', () => {
    expect(PAST.years).toEqual([2010, 2021])
    expect(PAST.sha256).toBe('a7c8036d4ad0094c8d96efc800511379fdc10ffcb96cabc2644eff4d1f5369cf')
    expect(PAST.plants).toBe(HAND.pastPlants)
  })
  it('prices a change at the plant\'s own bills, equal to the hand answer', () => {
    const list = possibleChanges(cc0015())
    for (const code of ['2.4236', '2.2511']) {
      const c = list.find((x) => x.code === code)!, h = HAND[`cc0015 ${code}`]
      expect([c.lines[0].quantity, c.lines[0].unit, c.saves, c.savesFrom, c.savesTo]).toEqual([h.units, h.unit, h.saves, h.savesFrom, h.savesTo])
    }
  })
  it('gives kg at the site\'s own factor, and says why when it cannot', () => {
    const c = possibleChanges(complete()).find((x) => x.code === '2.4236')!
    const ec = c.lines.find((l) => l.resource === 'EC')!
    expect(Number(c.kg)).toBeCloseTo(Number(ec.quantity) * 0.4, 6)
    const none = possibleChanges(cc0015()).find((x) => x.code === '2.4236')!
    expect(none.kg).toBeNull()
    expect(none.missing).toBe('Carbon not known: not read here.')
  })
  it('never works a yearly figure from part of a year, and never shows a zero for one it does not know', () => {
    const f = complete(); LACKING[3](f)
    for (const c of possibleChanges(f)) {
      if (c.uses.includes('EC')) { expect(c.saves).toBeNull(); expect(c.missing).toMatch(/245 days, not a whole year/) }
      expect(c.saves).not.toBe('0.00')
      expect(c.kg).not.toBe('0')
      if (c.saves == null || c.kg == null) expect(c.missing).toBeTruthy()
    }
  })
  it('leaves out what needs gas when none is bought, what is on Plan and what was turned down', () => {
    const f = complete(), all = possibleChanges(f).map((c) => c.code)
    expect(all).toContain('2.2437')
    LACKING[2](f)
    const gasOnly = new Set(PAST.changes.filter((c) => c.needsGas).map((c) => c.code))
    expect(possibleChanges(f).filter((c) => gasOnly.has(c.code))).toEqual([])
    const g = { ...complete(), inPlan: [all[1]], turnedDown: [all[2], 'reuse:UN1268'] }
    const left = possibleChanges(g).map((c) => c.code)
    for (const c of [...g.inPlan, ...g.turnedDown]) expect(left).not.toContain(c)
  })
  it('every figure on the list says what it is worked from', () => {
    for (const c of possibleChanges(complete())) {
      for (const l of c.lines) expect(l.how.length).toBeGreaterThan(20)
      if (c.lines.length) expect(c.cites.length, c.words).toBeGreaterThan(0)
      expect(c.firmUp).toBeTruthy()
    }
    expect(topTen(possibleChanges(complete()))).toHaveLength(10)
  })
})

describe('chemical reuse', () => {
  it('finds CC0015\'s spent solvent (a simulated record) with $ and kg equal to the hand answer', () => {
    const [r] = reuseOf(cc0015()), h = HAND.cc0015Solvent
    expect([r.saves, r.savesAtMost, kg3(r.kg), kg3(r.kgAtMost), r.simulated]).toEqual([h.saves, h.savesAtMost, h.kgCo2e, h.kgCo2eAtMost, true])
    expect(r.bought).toMatchObject({ saves: null, kg: null, why: 'no purchase of it is on record' })
    expect(r.missing).toBe('What it saves on buying is not known: no purchase of it is on record.')
    expect(r.wants).toEqual(['chemical_purchases'])
    const c = possibleChanges(cc0015())[0]
    expect(c.kind).toBe('reuse')
    expect(c.howSure).toContain(ASK_AN_ENGINEER)
  })
  it('works both sides when both are on record, and saves no more on buying than is bought', () => {
    const f = complete(), h = HAND.madeUpShop
    const [r] = reuseOf(f)
    expect([r.thrownAway.saves, kg3(r.thrownAway.kg), r.bought.saves, kg3(r.bought.kg), r.saves, kg3(r.kg), r.missing]).toEqual([h.thrownAway.saves, h.thrownAway.kgCo2e, h.boughtAgain.saves, h.boughtAgain.kgCo2e, h.saves, h.kgCo2e, null])
    f.bought[0] = { ...f.bought[0], kg: '300', paid: '900.00' }
    const [less] = reuseOf(f), l = HAND.madeUpShopBuysLess
    expect([less.bought.saves, kg3(less.bought.kg), less.saves, kg3(less.kg)]).toEqual([l.boughtAgain.saves, l.boughtAgain.kgCo2e, l.saves, l.kgCo2e])
  })
  it('gives no figure for an acid: nothing published is held for it', () => {
    const f = complete(); LACKING[20](f)
    const [r] = reuseOf(f)
    expect([r.saves, r.kg]).toEqual([null, null])
    expect(r.missing).toMatch(/^How much spent sulfuric acid can be used again is not known/)
  })
  it('does not call rags, sludge, paint waste or oily water a chemical that can be used again', () => {
    for (const w of ['Solvent contaminated rags', 'Waste paint related material', 'Still bottoms from solvent recovery', 'Oily water', 'Acid sludge', 'Used oil filters', 'Water based solvent free cleaner', 'Office paper']) expect(chemicalIn(w), w).toBeNull()
    expect(chemicalIn('UN1268, Waste Petroleum distillates, n.o.s., 3, III Spent degreasing solvent from parts cleaning.')?.id).toBe('petroleum_solvent')
    expect(chemicalIn('Acetone, technical, 55 gal drum')?.id).toBe('acetone')
  })
})

describe('the record it needs', () => {
  const { cases } = answers('missing-records.json') as { cases: Array<{ n: number; lacks: string; asks: string; unlocks: string }> }
  it('asks a complete plant for nothing', () => expect(recordsToAsk(complete())).toEqual([]))
  it('there are 20 cases, each a different record', () => expect(new Set(cases.map((c) => c.asks)).size).toBe(20))
  for (const c of cases) it(`${c.n}. a plant that lacks ${c.lacks}`, () => {
    const f = complete(); LACKING[c.n](f)
    const asked = recordsToAsk(f)
    expect(asked.map((a) => a.code)).toEqual([c.asks])
    expect(asked[0].unlocks.toLowerCase()).toContain(c.unlocks)
  })
})

describe('a real site\'s year (Saratoga Village, New York, 2024: public bills, a housing site)', () => {
  const real = answers('real-year-2024.json').hand
  const site = (): PlantFacts => ({
    ...complete(), year: 2024, naics: null, thrownAway: [], bought: [],
    energy: [
      { service: 'electricity', quantity: real.kWh, unit: 'kWh', cost: real.usdByTheKwh, demand: { quantity: real.kWMonths, cost: real.usdByTheKw }, days: 366, factor: { kgPerUnit: '0.4427741919755', unit: 'kWh', source: 'EPA hub, NYCW' }, cites: [] },
      { service: 'naturalGas', quantity: real.MMBtu, unit: 'MMBtu', cost: real.usdGas, demand: null, days: 366, factor: { kgPerUnit: '53.1143', unit: 'MMBtu', source: 'EPA hub' }, cites: [] },
    ],
  })
  const list = possibleChanges(site(), PAST.changes.length)
  for (const code of ['2.4236', '2.2511', '2.7142', '2.7135', '2.4146', '2.2437']) it(`${code}: $ and kg equal the hand answer`, () => {
    const c = list.find((x) => x.code === code)!, h = real[code], [first, second] = c.lines
    // The bills' totals are given here to the cent, so a kg can differ in its third decimal.
    expect([first.saves, Number(first.quantity).toFixed(2), Number(c.kg).toFixed(1)]).toEqual([h.saves, Number(h.units).toFixed(2), Number(h.kgCo2e).toFixed(1)])
    expect([second?.saves, c.saves]).toEqual([h.demand?.saves, h.savesWithDemand ?? h.saves])
  })
})
