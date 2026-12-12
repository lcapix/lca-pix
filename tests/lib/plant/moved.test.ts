// What an edit on the plant moved (lib/plant/moved.ts), on the base plant CC0015's tier map
// (tests/fixtures/plant-flow/cc0015.json, its files SIMULATED under doc 14 D1). The edits are the fixture changed the
// way the server's answer changes: the waste taken off and put back on Machining (its box gone and back), a place renamed, and a
// product's year figure nudged under and over what the map prints.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { tierMap } from '@/lib/plant/tier-map'
import Decimal from 'decimal.js'
import { movedLine, printed, whatMoved } from '@/lib/plant/moved'

const snap = JSON.parse(fs.readFileSync(path.join(__dirname, '../../fixtures/plant-flow/cc0015.json'), 'utf8'))
const map = (plant = snap.plant) => tierMap(snap.ledger, plant, snap.drawing)
const noWaste = () => {
  const plant = structuredClone(snap.plant)
  for (const p of plant.places) p.figures = p.figures.filter((f: any) => !/^waste /i.test(f.item))
  return plant
}

describe('what an edit on the plant moved', () => {
  it('nothing, when the map is the same', () => {
    expect(whatMoved(map(), map())).toEqual([])
  })

  it('placing the waste at Machining: its carbon, its line\'s and the site\'s go up by the waste\'s kg; the waste box is new', () => {
    const after = map()!
    const waste = after.boxes.find((b) => b.kind === 'waste')!
    const moved = whatMoved(map(noWaste()), after)
    expect(moved.map(movedLine)).toEqual([
      'Machining: carbon 212,948.1 kg → 261,372.4 kg (up 48,424.3 kg)',
      'Filter line: carbon 212,948.1 kg → 261,372.4 kg (up 48,424.3 kg)',
      'ITAC CC0015: carbon 960,300.9 kg → 1,008,725.2 kg (up 48,424.3 kg)',
      'Waste UN1268, Spent degreasing solvent from parts cleaning is new on the map: cost $109,370.14; carbon 48,424.3 kg',
    ])
    // Each rise is the waste box's own figure: the edit moved the waste's kg and nothing else.
    const rise = `up ${printed('carbon', new Decimal(waste.carbon.value!))}`
    expect(rise).toBe('up 48,424.3 kg')
    expect(moved.filter((m) => m.change === 'moved').every((m) => m.figs.length === 1 && m.figs[0].mode === 'carbon' && m.figs[0].by === rise)).toBe(true)
  })

  it('taking the waste off: the same, the other way', () => {
    expect(whatMoved(map(), map(noWaste())).map(movedLine)).toEqual([
      'Machining: carbon 261,372.4 kg → 212,948.1 kg (down 48,424.3 kg)',
      'Filter line: carbon 261,372.4 kg → 212,948.1 kg (down 48,424.3 kg)',
      'ITAC CC0015: carbon 1,008,725.2 kg → 960,300.9 kg (down 48,424.3 kg)',
      'Waste UN1268, Spent degreasing solvent from parts cleaning is no longer on the map: it was cost $109,370.14; carbon 48,424.3 kg',
    ])
  })

  it('a rename is named, with its figures unchanged', () => {
    const plant = structuredClone(snap.plant)
    plant.places.find((p: any) => p.name === 'Machining').name = 'CNC machining'
    expect(whatMoved(map(), map(plant)).map(movedLine)).toEqual(['CNC machining (was Machining): renamed, its figures unchanged'])
  })

  it('a product first, and only a change the map would print: under a cent is not a change', () => {
    const under = structuredClone(snap.plant)
    under.products[0].whole.yearCost = '4553586.854' // $4,553,586.85 either way
    expect(whatMoved(map(), map(under))).toEqual([])
    const over = structuredClone(snap.plant)
    over.products[0].whole.yearCost = '4567302.24'
    const moved = whatMoved(map(), map(over))
    expect(moved[0].kind).toBe('product')
    expect(movedLine(moved[0])).toBe('Aerospace filtration, product 1: cost $4,553,586.85 → $4,567,302.24 (up $13,715.39)')
  })

  it('with no map before (the first places), every box is new', () => {
    const moved = whatMoved(null, map())
    expect(moved.length).toBe(map()!.boxes.length)
    expect(moved.every((m) => m.change === 'new')).toBe(true)
    expect(moved[0].kind).toBe('product')
  })
})
