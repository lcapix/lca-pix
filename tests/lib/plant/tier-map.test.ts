// The tier map's figures (lib/plant/tier-map.ts) on what the screens answered for the base plant CC0015
// (tests/fixtures/plant-flow/cc0015.json, from tests/promises/snapshot.mjs; its files are SIMULATED under doc 14 D1).
// One map for cost and carbon: the same boxes in both, only the figures change. The figures expected here are the
// books', the bills' and the overview's own (tests/lib/plant/flow.test.ts), added by hand.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import Decimal from 'decimal.js'
import { tierMap, type TierMap } from '@/lib/plant/tier-map'

const snap = JSON.parse(fs.readFileSync(path.join(__dirname, '../../fixtures/plant-flow/cc0015.json'), 'utf8'))
const box = (m: TierMap, k: string) => m.boxes.find((b) => b.key === k)!
const named = (m: TierMap, name: string) => m.boxes.find((b) => b.name === name)!
const sum = (xs: Array<string | null>) => xs.reduce((a, x) => a.plus(x ?? 0), new Decimal(0))

describe('the tier map (CC0015, 2023)', () => {
  const m = tierMap(snap.ledger, snap.plant, snap.drawing)!

  it('has both views, and both add up', () => {
    expect(m.has).toEqual({ cost: true, carbon: true })
    expect(m.off).toEqual([])
    expect(m.tied).toEqual({ cost: true, carbon: true })
  })

  it('draws the same boxes in both views: three in, the site, the line, two work centres, overheads, two products, the waste', () => {
    expect(m.boxes.map((b) => `${b.kind}:${b.name}`).sort()).toEqual([
      'input:Electricity', 'input:Materials bought', 'input:Natural gas',
      'place:Assembly and test', 'place:Filter line', 'place:Machining',
      'product:Aerospace filtration, product 1', 'product:Aerospace filtration, product 2',
      "rest:Overheads (the site's rest)", 'site:ITAC CC0015',
      'waste:Waste UN1268, Spent degreasing solvent from parts cleaning',
    ])
    // No box is ever a drawn zero: either a figure above zero, or words.
    for (const b of m.boxes) for (const f of [b.cost, b.carbon]) {
      expect(f.value == null ? !!f.words : new Decimal(f.value).gt(0)).toBe(true)
    }
  })

  it('cost: the bills and the materials come in; the site is what making cost, its places and overheads under it', () => {
    expect(box(m, 'in:electricity').cost.value).toBe('142940.17')
    expect(box(m, 'in:natural gas').cost.value).toBe('102130.00')
    expect(box(m, 'in:materials').cost.value).toBe('12701878.79')
    expect(box(m, 'in:materials').cost.sub).toBe('none priced into a product yet')
    expect(box(m, 'site').cost.value).toBe('26135881.93')
    expect(box(m, 'site').cost.facts).toContain('$12,701,878.79 of it is materials not in a product yet.')
    expect(named(m, 'Filter line').cost.value).toBe('7213090.14') // 3,706,284.61 + 3,506,805.53
    expect(named(m, 'Machining').cost.value).toBe('3706284.61')
    expect(named(m, 'Assembly and test').cost.value).toBe('3506805.53')
    expect(box(m, 'rest').cost.value).toBe('6220913.00')
    // the site = its line + overheads + the materials not in a product yet
    expect(sum(['7213090.14', '6220913.00', '12701878.79']).toFixed(2)).toBe('26135881.93')
  })

  it('cost: each work centre shows its people, machines and energy, the hours it used, and what it left unused', () => {
    const mc = named(m, 'Machining').cost
    expect(mc.sub).toBe('39.9% of its hours used')
    expect(mc.lines).toEqual([
      { name: 'People', value: '2104083.32' },
      { name: 'Machines, buildings and overhead', value: '1544650.81' }, // 6110 451,780.93 + 6200 1,092,869.88
      { name: 'Energy its steps carry', value: '57550.48' },
    ])
    expect(mc.facts).toContain('18,240 of 45,697 h used (39.9%).')
    expect(mc.facts).toContain('Unused: 27,457 h, $2,192,338.51; it stays here, no product carries it.')
    expect(mc.facts).toContain('6200 Depreciation: $1,092,869.88')
    expect(mc.facts).toContain('Machining, CC0015-payroll-simulated.xlsx: $2,104,083.32')
    expect(named(m, 'Assembly and test').cost.sub).toBe('39.1% of its hours used')
  })

  it('cost: the products carry their year as Products has it, a piece under it; unused capacity stays in the middle', () => {
    const p1 = box(m, 'product:aerospace filtration, product 1').cost
    expect(p1.value).toBe('4553586.85')
    expect(p1.sub).toBe('$99.86 a piece, 45,600 made')
    expect(p1.lines.map((l) => l.name)).toEqual(["Overheads (the site's rest)", 'Machining', 'Assembly and test'])
    // products + unused = the plant's own (its places and overheads)
    expect(sum(['4553586.86', '4553586.85', '2192338.51', '2134490.92']).toFixed(2)).toBe(sum(['7213090.14', '6220913.00']).toFixed(2))
  })

  it("cost: the waste's hauler dollars are the books' refuse line, in Overheads, adding nothing", () => {
    const w = box(m, 'waste:waste un1268: un1268, waste petroleum distillates, n.o.s., 3, iii')
    expect(w.cost.value).toBe('109370.14')
    expect(w.cost.sub).toBe('in Overheads')
    expect(w.from).toBe('place:3')
  })

  it('carbon: the bills come in; materials are said, not drawn; the site is its energy and the waste its steps send out', () => {
    expect(box(m, 'in:electricity').carbon.value).toBe('518018.114')
    expect(box(m, 'in:natural gas').carbon.value).toBe('442282.776')
    expect(box(m, 'in:materials').carbon).toMatchObject({ value: null, words: "in each product's recipe" })
    expect(box(m, 'site').carbon.value).toBe('1008725.168') // 518,018.114 + 442,282.776 + 48,424.278
    expect(named(m, 'Filter line').carbon.value).toBe('261372.398')
    expect(named(m, 'Machining').carbon.value).toBe('261372.398') // 212,948.120 machine power + 48,424.278 waste
    expect(named(m, 'Assembly and test').carbon).toMatchObject({ value: null, words: 'no energy measured' })
    expect(box(m, 'rest').carbon.value).toBe('747352.770')
    expect(sum(['261372.398', '747352.770']).toFixed(3)).toBe('1008725.168')
  })

  it('carbon: where each input goes, and the products as Products gives them', () => {
    expect(box(m, 'in:electricity').carbon.lines).toEqual([
      { name: 'At no work centre, in Overheads', value: '250761.520', gap: true },
      { name: 'Machining (machine power)', value: '212948.120' },
      { name: 'Lighting, in Overheads', value: '54308.474' },
    ])
    expect(box(m, 'in:electricity').reaches!.sort()).toEqual(['3', 'rest'])
    expect(box(m, 'in:natural gas').reaches).toEqual(['rest'])
    const p1 = box(m, 'product:aerospace filtration, product 1').carbon
    expect(p1.value).toBe('579621.737')
    expect(p1.sub).toBe('12.711 kg a piece, 45,600 made')
    expect(p1.facts[0]).toBe("504,362.6 kg of it is this site's: its steps and its share of Overheads.")
    const w = box(m, 'waste:waste un1268: un1268, waste petroleum distillates, n.o.s., 3, iii').carbon
    expect(w).toMatchObject({ value: '48424.278', sub: 'counted in the products' })
  })

  it("draws the lines: each input into the site, the tree down to the work centres, out to the products, the waste dotted", () => {
    const line = (from: string, to: string) => m.lines.find((l) => l.from === from && l.to === to)
    expect(line('in:electricity', 'site')).toMatchObject({ cost: '142940.17', carbon: '518018.114' })
    expect(line('in:materials', 'site')).toMatchObject({ cost: '12701878.79', carbon: null })
    expect(line('site', 'place:5')).toMatchObject({ cost: '7213090.14', carbon: '261372.398' })
    expect(line('place:5', 'place:4')).toMatchObject({ cost: '3506805.53', carbon: null })
    expect(line('site', 'rest')).toMatchObject({ cost: '6220913.00', carbon: '747352.770' })
    expect(line('place:3', 'waste:waste un1268: un1268, waste petroleum distillates, n.o.s., 3, iii')).toMatchObject({ dotted: true })
    // Out of the plant: every product's lines add up to what the overview sends it from this site.
    const toP = (k: string, part: 'cost' | 'carbon') => sum(m.lines.filter((l) => l.to === k).map((l) => l[part]))
    expect(toP('product:aerospace filtration, product 1', 'carbon').toFixed(3)).toBe('504362.584')
    expect(toP('product:aerospace filtration, product 2', 'carbon').toFixed(3)).toBe('504362.584')
    expect(toP('product:aerospace filtration, product 1', 'cost').plus(toP('product:aerospace filtration, product 2', 'cost')).toFixed(2)).toBe('9107173.71')
  })
})

describe('the tier map before the waste is recorded', () => {
  // The same plant with no waste on a step: the site is its energy alone, and it still adds up to the gram.
  const plant = structuredClone(snap.plant)
  for (const p of plant.places) p.figures = p.figures.filter((f: any) => !/^waste /i.test(f.item))
  const m = tierMap(snap.ledger, plant, snap.drawing)!
  it('adds up, with no waste box', () => {
    expect(m.off).toEqual([])
    expect(m.tied.carbon).toBe(true)
    expect(box(m, 'site').carbon.value).toBe('960300.890') // 518,018.114 + 442,282.776
    expect(named(m, 'Machining').carbon.value).toBe('212948.120')
    expect(m.boxes.some((b) => b.kind === 'waste')).toBe(false)
  })
})
