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
    // A run with no product line (the Odoo exports carry no bills): every product says it has no share this year.
    const shared = drawPlant(p.all, noBills, [{ product: null, cost: '0.00', kg: '0.000', year: 2026, reason: 'nothing made at the site in 2026 is in the records, so its bills reach no product' }])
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
    expect(d.site).toEqual({ name: 'TT0355', cost: '396500.00', scope1Kg: '414207.697', scope2Kg: '793049.202', totalKg: null })
    expect(d.products.map((x) => [x.name, x.through])).toEqual([['Carpet Underlay', []]])
    // With no split from Site, no stream carries a kg (never a zero).
    expect(d.streams.map((s) => s.kg)).toEqual([null, null, null])
  })

  it("gives each stream the kg Site's split gives it, by the stream's word, and the site its total", () => {
    next = 1
    // The split as Site gives it for TT0355 (the emission run's kg, each rounded once to 0.1 kg).
    const withSplit = { ...tt0355, totalKg: '1207256.9', streamKg: { Electricity: '793049.2', 'Natural gas': '346305.2', LPG: '67902.5' } }
    const d = drawPlant([], withSplit, null)
    expect(d.streams.map((s) => [s.name, s.kg])).toEqual([['Electricity', '793049.2'], ['Natural gas', '346305.2'], ['LPG', '67902.5']])
    expect(d.site.totalKg).toBe('1207256.9')
  })

  it("draws a year's statement's electricity used, demand and fees as one stream, its three rows named", () => {
    next = 1
    const used = row('Total yearly electricity consumption (kWh)', 'energy', null, { kind: 'energy', status: 'accepted' })
    const demand = row('Total yearly electricity demand (kW-month-year)', 'energy', null, { kind: 'energy', status: 'draft' })
    const fees = row('Total yearly electricity fees', 'energy', null, { kind: 'energy', status: 'accepted' })
    const gas = row('Total yearly natural gas consumption (MMBtu)', 'energy', null, { kind: 'energy', status: 'accepted' })
    const lpg = row('Total yearly LPG consumption (MMBtu)', 'energy', null, { kind: 'energy', status: 'accepted' })
    const d = drawPlant([used, demand, fees, gas, lpg], tt0355, null)
    expect(d.streams.map((s) => [s.name, s.cost, s.ids, s.look, s.charges.length])).toEqual([
      ['Electricity', '298574.00', [used.id, demand.id, fees.id], 'draft', 3],
      ['Natural gas', '77507.00', [gas.id], 'accepted', 1],
      ['LPG', '20419.00', [lpg.id], 'accepted', 1],
    ])
    expect(d.streams[0].printed).toEqual(['Total yearly electricity consumption (kWh)', 'Total yearly electricity demand (kW-month-year)', 'Total yearly electricity fees'])
    expect(d.leftOff).toEqual([])
  })

  it("gives a product its share from the share run's rows, and keeps the remainder named", () => {
    next = 1
    const p = row('Carpet Underlay', 'product', null, { kind: 'product', status: 'accepted' })
    const d = drawPlant([p], tt0355, [
      { product: 'Carpet Underlay', cost: '396500.00', kg: '1207256.899', year: 2026, reason: null },
      { product: null, cost: '0.00', kg: '0.000', year: 2026, reason: 'nothing left: Carpet Underlay is the one product made at TT0355 in 2026, so it takes the whole of its bills' },
    ])
    expect(d.products[0].share).toEqual({ cost: '396500.00', kg: '1207256.899', said: "its share of the site's energy in 2026, by units made" })
    expect(d.remainder?.cost).toBe('0.00')
    expect(drawPlant([p], tt0355, null).products[0].share.said).toBe("its share of the site's energy is not worked out yet")
  })

  it("matches a stream's printed name to the bills' service", () => {
    expect(servicesOf('Total yearly electricity demand (kW-month-year)')).toEqual(['electricity'])
    expect(servicesOf('Total yearly LPG consumption (MMBtu)')).toEqual(['lpg'])
    expect(servicesOf('Natural Gas')).toEqual(['naturalGas'])
    expect(servicesOf(' LPG ')).toEqual(['propane', 'lpg'])
    expect(servicesOf('Electricity')).toEqual(['electricity'])
    expect(servicesOf('Carpet Underlay')).toEqual([])
  })
})
