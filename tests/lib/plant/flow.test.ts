// The Plant map's overview of the site (lib/plant/flow.ts), on what the screens answered for the base plant CC0015
// (tests/fixtures/plant-flow/cc0015.json, from tests/promises/snapshot.mjs; its files are SIMULATED under doc 14 D1).
// The figures expected here are the ledger's and the map's own, added by hand from that file.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import Decimal from 'decimal.js'
import { carbonFlow, costFlow, split } from '@/lib/plant/flow'

const snap = JSON.parse(fs.readFileSync(path.join(__dirname, '../../fixtures/plant-flow/cc0015.json'), 'utf8'))
const node = (v: any, id: string) => v.nodes.find((n: any) => n.id === id)
const byLabel = (v: any, label: string) => v.nodes.find((n: any) => n.label === label)

describe('split', () => {
  it('adds up to the whole exactly', () => {
    const parts = split(new Decimal('100.00'), [new Decimal(1), new Decimal(1), new Decimal(1)], 2)
    expect(parts.map((p) => p.toFixed(2))).toEqual(['33.34', '33.33', '33.33'])
  })
})

describe('the cost view (CC0015, 2023)', () => {
  const v = costFlow(snap.ledger, snap.plant)!
  it('adds up: what came in is what making cost, every box in equals out, and it all goes out', () => {
    expect(v.off).toEqual([])
    expect(v.tied).toBe(true)
    expect(v.total).toBe('26135881.93')
  })
  it('brings in the books\' four groups, as Home has them', () => {
    expect(node(v, 'in:people').value).toBe('8393587.74')
    expect(node(v, 'in:overhead').value).toBe('4795345.23')
    expect(node(v, 'in:energy').value).toBe('245070.17')
    expect(node(v, 'in:materials').value).toBe('12701878.79')
    expect(node(v, 'in:overhead').lines.map((l: any) => l.name)).toContain('6200 Depreciation')
  })
  it('draws the work centres: Machining holds its pool and the energy its steps carry; Assembly says it has no energy', () => {
    const m = byLabel(v, 'Machining'), a = byLabel(v, 'Assembly and test')
    expect(m.value).toBe('3706284.61') // 3,648,734.13 pool + 57,550.48 machine power
    expect(m.within).toBe('Filter line')
    expect(m.noEnergy).toBe(false)
    expect(a.value).toBe('3506805.53')
    expect(a.noEnergy).toBe(true)
    expect(a.facts[0]).toBe('30,400 of 77,684 h used (39.1%)')
  })
  it("draws the site's rest with its own lines, the energy no work centre measures among them", () => {
    const r = node(v, 'rest')
    expect(r.value).toBe('6220913.00')
    expect(r.lines.find((l: any) => l.gap)).toEqual({ name: 'Energy at no work centre', value: '147320.25', gap: true })
    expect(r.lines.map((l: any) => l.name)).toEqual(expect.arrayContaining(['Salaried staff', 'Rent, buildings and equipment', 'Refuse removal', 'Lighting', 'Space heating']))
  })
  it('sends out the products, unused capacity and the materials no product holds yet', () => {
    expect(node(v, 'out:unused').value).toBe('4326829.43')
    expect(node(v, 'out:materialsLeft').value).toBe('12701878.79')
    const products = v.nodes.filter((n: any) => n.kind === 'product')
    expect(products.reduce((a: Decimal, n: any) => a.plus(n.value), new Decimal(0)).toFixed(2)).toBe('9107173.71')
    expect(node(v, 'out:notPlaced')).toBeUndefined()
  })
  it('names what the books keep outside making, apart', () => {
    expect(v.aside).toEqual([{ name: 'Advertising', value: '63430.70' }])
  })
})

describe('the carbon view (CC0015, 2023)', () => {
  const v = carbonFlow(snap.plant, snap.drawing)!
  it('adds up to the gram: the bills and the placed waste in, the products out', () => {
    expect(v.off).toEqual([])
    expect(v.total).toBe('1008725.168') // 518,018.114 + 442,282.776 + 48,424.278
  })
  it('draws Machining with its machine power and its waste, and Assembly as having no energy measured', () => {
    expect(byLabel(v, 'Machining').value).toBe('261372.398')
    expect(byLabel(v, 'Assembly and test').noEnergy).toBe(true)
    expect(byLabel(v, 'Assembly and test').value).toBe('0.000')
  })
  it("puts the standing loads and what no work centre measures in the site's rest", () => {
    const r = node(v, 'rest')
    expect(r.value).toBe('747352.770')
    expect(r.lines.filter((l: any) => l.gap).map((l: any) => l.value)).toEqual(['331712.082', '250761.520'])
  })
  it("gives each product this site's kg: its steps' loads and its share of the rest", () => {
    const products = v.nodes.filter((n: any) => n.kind === 'product')
    expect(products.map((n: any) => n.value)).toEqual(['504362.584', '504362.584'])
  })
})
