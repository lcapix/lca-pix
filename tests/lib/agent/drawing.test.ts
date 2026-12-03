/**
 * The drawing's layout, from proposal rows and the engine's figures. The names are the Odoo demo company's (the tiers
 * case); the bills are ITAC TT0355's fiscal-year record as answer set itac-tt0355-gt1003.md states it (energy cost
 * $396,500: electricity 220,714, demand 42,890, fees 34,970, natural gas 77,507, LPG 20,419).
 */
import { describe, expect, it } from 'vitest'
import { drawPlant, servicesOf, type EngineSite } from '@/lib/agent/drawing'
import type { ProposalRow } from '@/lib/agent/store'

let next = 1
const row = (name: string, tier: ProposalRow['tier'], parentId: number | null, o: Partial<ProposalRow> = {}): ProposalRow => ({
  id: next++, kind: 'work_centre', name, tier, parentId, question: null, why: null, answeredTier: null, answeredParentId: null,
  status: 'draft', decidedBy: null, decidedAt: null, reason: null, placeId: null, serves: [], cites: [], ...o,
})
const at = (r: number) => [{ documentId: 1, file: 'odoo-demo-exports-as-tabs.xlsx › operations.csv', row: `row ${r}` }]
const noBills: EngineSite = { name: 'The site', energyCost: null, scope1Kg: null, scope2LocationKg: null, charges: [] }

function odoo() {
  next = 1
  const drawer = row('Drawer', 'product', null, { kind: 'product', status: 'accepted' })
  const table = row('Table', 'product', null, { kind: 'product' })
  const a1 = row('Assembly 1', 'line', null, { status: 'accepted', serves: [drawer.id, table.id] })
  const d1 = row('Drill 1', 'line', null, { serves: [drawer.id] })
  const a2 = row('Assembly 2', 'line', null, { status: 'rejected', reason: 'not in use' })
  const longTime = row('Long time assembly', 'operation', a1.id, { kind: 'operation', serves: [drawer.id], cites: at(5) })
  const testing = row('Testing', 'operation', a1.id, { kind: 'operation', serves: [drawer.id], cites: at(4), status: 'accepted' })
  const packing = row('Packing', 'operation', d1.id, { kind: 'operation', serves: [drawer.id], cites: at(3) })
  const open = row('Wood Panel', null, null, { kind: 'product', question: 'Is Wood Panel made here?' })
  return { all: [drawer, table, a1, d1, a2, longTime, testing, packing, open], drawer, table, a1, d1, a2, testing, longTime, packing, open }
}

describe('the plant drawing', () => {
  it('draws each line as a lane with its operations in the order the files print them', () => {
    const p = odoo()
    const d = drawPlant(p.all, noBills, null)
    expect(d.lanes.map((l) => l.line.name)).toEqual(['Assembly 1', 'Drill 1'])
    expect(d.lanes[0].inside.map((x) => x.name)).toEqual(['Testing', 'Long time assembly'])
    expect(d.lanes[1].inside.map((x) => [x.name, x.depth])).toEqual([['Packing', 1]])
  })

  it('draws a draft dashed and an accepted proposal solid, and leaves out what was rejected or is still a question', () => {
    const p = odoo()
    const d = drawPlant(p.all, noBills, null)
    expect(d.lanes[0].line.look).toBe('accepted')
    expect(d.lanes[1].line.look).toBe('draft')
    expect(d.lanes[0].inside.find((x) => x.name === 'Testing')!.look).toBe('accepted')
    expect(d.lanes[0].inside.find((x) => x.name === 'Long time assembly')!.look).toBe('draft')
    expect(d.leftOff).toEqual([
      { id: p.a2.id, name: 'Assembly 2', why: 'rejected' },
      { id: p.open.id, name: 'Wood Panel', why: 'a question is open' },
    ])
  })

  it('joins each product to the places that serve it', () => {
    const p = odoo()
    const d = drawPlant(p.all, noBills, null)
    const drawer = d.products.find((x) => x.name === 'Drawer')!
    expect(drawer.through.sort()).toEqual([p.a1.id, p.d1.id, p.longTime.id, p.testing.id, p.packing.id].sort())
    expect(d.products.find((x) => x.name === 'Table')!.through).toEqual([p.a1.id])
  })

  it('draws an answered question where the person put it, and nothing under a rejected place', () => {
    const p = odoo()
    p.open.answeredTier = 'product'
    p.open.status = 'accepted'
    const orphan = row('Manual Assembly', 'operation', p.a2.id, { kind: 'operation' })
    const d = drawPlant([...p.all, orphan], noBills, null)
    expect(d.products.map((x) => x.name)).toContain('Wood Panel')
    expect(d.leftOff).toContainEqual({ id: orphan.id, name: 'Manual Assembly', why: 'the place above it is not on the map' })
  })

  it("says a product's share is not worked out yet until the share run exists, and shows it when it does", () => {
    const p = odoo()
    expect(drawPlant(p.all, noBills, null).products[0].share).toEqual({ cost: null, kg: null, said: "its share of the site's energy is not worked out yet" })
    const shared = drawPlant(p.all, noBills, [{ product: 'drawer', cost: '12.34', kg: '5.678' }])
    expect(shared.products.find((x) => x.name === 'Drawer')!.share).toEqual({ cost: '12.34', kg: '5.678', said: "its share of the site's energy, by what it made" })
    expect(shared.products.find((x) => x.name === 'Table')!.share.said).toBe('no share: nothing made of it is recorded for the year')
  })
})

describe('the energy into the site (ITAC TT0355)', () => {
  const tt0355: EngineSite = {
    name: 'TT0355', energyCost: '396500.00', scope1Kg: '414207.697', scope2LocationKg: '793049.202',
    charges: [
      { service: 'electricity', label: 'Electricity', cost: '220714', quantity: '2948091', unit: 'kWh', cell: 'Energy row 4' },
      { service: 'electricity', label: 'Electricity demand', cost: '42890', quantity: '12961', unit: 'kW-month-year', cell: 'Energy row 5' },
      { service: 'electricity', label: 'Electricity fees', cost: '34970', quantity: null, unit: null, cell: 'Energy row 6' },
      { service: 'naturalGas', label: 'Natural gas', cost: '77507', quantity: '6520', unit: 'MMBtu', cell: 'Energy row 7' },
      { service: 'lpg', label: 'LPG', cost: '20419', quantity: '1096', unit: 'MMBtu', cell: 'Energy row 8' },
    ],
  }

  it('draws each stream the bills carry, demand and fees as charges on electricity, to the cent', () => {
    next = 1
    const gas = row('Natural gas', 'energy', null, { kind: 'energy', status: 'accepted' })
    const product = row('Carpet Underlay', 'product', null, { kind: 'product', status: 'accepted' })
    const d = drawPlant([gas, product], tt0355, null)
    expect(d.lanes).toEqual([])
    expect(d.streams.map((s) => [s.name, s.cost, s.id, s.charges.length])).toEqual([
      ['Natural gas', '77507.00', gas.id, 1],
      ['Electricity', '298574.00', null, 3],
      ['LPG', '20419.00', null, 1],
    ])
    const sum = d.streams.reduce((a, s) => a + Number(s.cost), 0)
    expect(sum.toFixed(2)).toBe(d.site.cost)
    expect(d.site).toEqual({ name: 'TT0355', cost: '396500.00', scope1Kg: '414207.697', scope2Kg: '793049.202' })
    expect(d.products.map((x) => [x.name, x.through])).toEqual([['Carpet Underlay', []]])
  })

  it("matches a stream's printed name to the bills' service", () => {
    expect(servicesOf('Natural Gas')).toEqual(['naturalGas'])
    expect(servicesOf(' LPG ')).toEqual(['propane', 'lpg'])
    expect(servicesOf('Electricity')).toEqual(['electricity'])
    expect(servicesOf('Carpet Underlay')).toEqual([])
  })
})
