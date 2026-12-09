// R5a (doc 14): drivers per run (the batch level). A setup's minutes per run are priced at the place's hourly rates
// (and so are capacity used); a rate per run is money per run; both spread over the year's runs and units made.
import { describe, expect, it } from 'vitest'
import { evaluate } from '@/lib/model/engine'
import type { Item, Model, Place } from '@/lib/model/types'
import { rateLoads } from '@/lib/plant/loads'
import { carryOf } from '@/lib/plant/carry'
import { coverage, walkInputs } from '@/lib/workspace/plausibility'

const src = { label: 'test', kind: 'typed' as const }
const item = (o: Partial<Item> & { id: string; name: string; category: Item['category'] }): Item => ({ prices: [], factors: [], ...o })
const steel = item({ id: 'steel', name: 'Steel', category: 'material', prices: [{ value: '2', perUnit: 'kg', source: src }], factors: [{ value: '1.5', perUnit: 'kg', rule: 'global', source: src }] })

const place = (o: { rate?: boolean } = {}): Place => ({
  id: '7', name: 'Machining', kind: 'operation', parentId: null, path: ['Plant'],
  drivers: [
    ...(o.rate === false ? [] : [{ id: 'd2', basis: 'hour' as const, label: 'Machinist', amount: '20', currency: 'USD', source: src }]),
    { id: 'd5', basis: 'batch', label: 'Setup', minutes: '30', source: { label: 'typed, simulated', kind: 'simulated' } },
    { id: 'd6', basis: 'batch', label: 'First-off inspection', amount: '12', currency: 'USD', source: src },
  ],
})

/** Base quantity 2, 15 min a piece at Machining. */
const model = (o: { runs?: string | null; rate?: boolean } = {}): Model => ({
  items: { steel, top: item({ id: 'top', name: 'Top', category: 'made', recipeId: 'top-v1' }) },
  recipes: {
    'top-v1': { id: 'top-v1', itemId: 'top', version: '1', baseQuantity: '2', unallocated: [], operations: [{
      id: 'op10', seq: 10, name: 'Mill', placeId: '7',
      inputs: [
        { id: 'in1', itemId: 'steel', label: 'steel', kind: 'component', quantity: '1', unit: 'kg', source: src },
        { id: 'in2', itemId: '', label: 'Time at Machining', kind: 'time', quantity: '30', unit: 'min', source: src },
      ],
    }] },
  },
  places: { '7': place({ rate: o.rate }) },
  ...(o.runs === null ? {} : { batches: { top: { runs: o.runs ?? '4', units: '100', year: 2025 } } }),
})

describe('drivers per run', () => {
  const opOf = (m: Model) => evaluate(m, 'top', { asOf: '2026-01-01' }).operations.find((x) => x.operationId === 'op10')!
  it('a setup is priced at the hourly rate; a rate per run is money per run; both over the runs per one made', () => {
    const op = opOf(model())
    // 4 runs for 100 made: 0.04 runs a piece. Setup 30 min a run: 0.02 h a piece x $20 = $0.40. Inspection $12 a run: $0.48.
    const setup = op.inputs.find((i) => i.inputId === 'op10@d5~d2')!
    expect([setup.label, setup.kind, setup.quantity, setup.cost]).toEqual(['Setup (Machinist)', 'rate', '0.02', '0.4'])
    expect(setup.fromPlace).toMatchObject({ driverId: 'd2', basis: 'hour', setup: { driverId: 'd5', label: 'Setup', hoursPerOne: '0.02' } })
    const insp = op.inputs.find((i) => i.inputId === 'op10@d6')!
    expect([insp.quantity, insp.unit, insp.cost]).toEqual(['0.04', 'run', '0.48'])
    // The step's own time is still 0.25 h at $20 ($5): the setup is on top of it.
    expect(op.inputs.find((i) => i.inputId === 'op10@d2')!.cost).toBe('5')
    const res = evaluate(model(), 'top', { asOf: '2026-01-01' })
    expect(res.cost).toBe('6.88')
    // The setup's hours count as hours used at the place's rate (capacity used), apart from the step's own time.
    const loads = rateLoads(model(), res).filter((l) => l.driverId === 'd2')
    expect(loads.map((l) => [l.unit, l.perOne.toFixed(), l.costPerOne?.toFixed()])).toEqual([['h', '0.25', '5'], ['h', '0.02', '0.4']])
  })
  it('with no runs in the records, the drivers per run wait and say so; the rest still counts', () => {
    const res = evaluate(model({ runs: null }), 'top', { asOf: '2026-01-01' })
    const op = res.operations.find((x) => x.operationId === 'op10')!
    expect(op.inputs.some((i) => i.inputId.startsWith('op10@d5') || i.inputId === 'op10@d6')).toBe(false)
    expect(JSON.stringify(res)).toContain('runs:op10')
    expect(res.cost).toBe('6')
  })
  it('a setup at a place with no hourly rate asks for one', () => {
    const res = evaluate(model({ rate: false }), 'top', { asOf: '2026-01-01' })
    expect(JSON.stringify(res)).toContain('setup:op10@d5')
  })
  it("with no rate at the place, a setup is priced at the step's own work centre rate from its record (as Odoo prices it)", () => {
    // An ERP's routing: the step's time is the work centre's labour item at $33.56 an hour (Odoo's own field).
    const m = model({ rate: false })
    m.items.wc = item({ id: 'wc', name: 'Assembly 1 time', category: 'labour', prices: [{ value: '33.56', perUnit: 'h', source: { label: 'work_centers.csv row 2, Cost per hour', kind: 'record' } }] })
    m.recipes['top-v1'].operations[0].inputs[1] = { id: 'in2', itemId: 'wc', label: 'Assembly 1 time', kind: 'driver', quantity: '30', unit: 'min', source: src }
    const res = evaluate(m, 'top', { asOf: '2026-01-01' })
    const setup = res.operations[0].inputs.find((i) => i.inputId === 'op10@d5~step-in2')!
    // 0.02 h a piece x $33.56 = $0.6712; no question asked.
    expect([setup.label, setup.quantity, setup.cost]).toEqual(["Setup (Assembly 1 time, the step's rate)", '0.02', '0.6712'])
    expect(JSON.stringify(res)).not.toContain('setup:op10@d5')
  })
})

describe('a transport leg', () => {
  const truck = item({ id: 'truck', name: 'Transport, combination truck; diesel powered', category: 'material', prices: [{ value: '0.2', perUnit: 'tkm', source: src }], factors: [{ value: '0.0884993171', perUnit: 't*km', rule: 'industry', source: src }] })
  const legModel = (km: string, o: { pieces?: boolean } = {}): Model => ({
    items: {
      steel: o.pieces ? { ...steel, weightKg: '0.5', weightSource: src } : steel, truck,
      top: item({ id: 'top', name: 'Top', category: 'made', recipeId: 'top-v1' }),
    },
    recipes: {
      'top-v1': { id: 'top-v1', itemId: 'top', version: '1', baseQuantity: '2', unallocated: [], operations: [{
        id: 'op10', seq: 10, name: 'Receive', inputs: [
          { id: 'in1', itemId: 'steel', label: 'steel', kind: 'component', quantity: o.pieces ? '4' : '2', unit: o.pieces ? 'piece' : 'kg', source: src },
          { id: 'leg', itemId: 'truck', label: 'Steel from the mill', kind: 'component', quantity: null, unit: 'tkm', source: src, leg: { carries: 'steel', distanceKm: '800' } },
        ],
      }] },
    },
  })
  it("its tonne-km are the part's kg per one made x km / 1000, priced and factored like any input", () => {
    // 2 kg of steel for 2 made: 1 kg each x 800 km = 0.8 t*km; $0.16 and 0.0707994537 kg CO2e (shown to 8 places).
    const line = evaluate(legModel('800'), 'top', { asOf: '2026-01-01' }).operations[0].inputs.find((i) => i.inputId === 'leg')!
    expect([line.quantity, line.unit, line.cost, line.kg]).toEqual(['0.8', 'tkm', '0.16', '0.07079945'])
    expect(line.trace).toContain('carries 1 kg of Steel per one made 800 km = 0.8 t*km')
    expect(line.massKg).toBeNull()
  })
  it('a part counted in pieces goes through its stated weight', () => {
    // 4 pieces x 0.5 kg for 2 made: 1 kg each, the same 0.8 t*km.
    const line = evaluate(legModel('800', { pieces: true }), 'top', { asOf: '2026-01-01' }).operations[0].inputs.find((i) => i.inputId === 'leg')!
    expect(line.quantity).toBe('0.8')
  })
  it('is an input the figures count, never a part of unknown mass', () => {
    // A delivery in t*km has no mass of its own: the mass check and the coverage weigh the steel alone (1 kg a Top).
    const model = legModel('800')
    const res = evaluate(model, 'top', { asOf: '2026-01-01' })
    const c = coverage(res, model)
    expect([c.inputs, c.costed, c.carboned, c.unknownMass, c.partsKg]).toEqual([2, 2, 2, 0, '1'])
    expect(walkInputs(res, model).filter((w) => w.delivery).map((w) => w.input.inputId)).toEqual(['leg'])
  })
})

describe('a made part made in its own orders', () => {
  // A Table (1 h at Assembly) takes one Top (0.5 h at Assembly); the Top has its own orders in the year.
  const at = (o: { topRuns: boolean }): Model => ({
    items: {
      table: item({ id: 'table', name: 'Table', category: 'made', recipeId: 'table-v1' }),
      // A shared made part (S6): no recipeId of its own, its recipe names it.
      top: item({ id: 'top', name: 'Top', category: 'made' }),
    },
    recipes: {
      'table-v1': { id: 'table-v1', itemId: 'table', version: '1', baseQuantity: '1', unallocated: [], operations: [{
        id: 't10', seq: 10, name: 'Assemble', placeId: '7', inputs: [
          { id: 't-in1', itemId: 'top', label: 'Top', kind: 'component', quantity: '1', unit: 'piece', source: src },
          { id: 't-in2', itemId: '', label: 'Time', kind: 'time', quantity: '60', unit: 'min', source: src },
        ],
      }] },
      'top-v1': { id: 'top-v1', itemId: 'top', version: '1', baseQuantity: '1', unallocated: [], operations: [{
        id: 'p10', seq: 10, name: 'Press', placeId: '7', inputs: [{ id: 'p-in1', itemId: '', label: 'Time', kind: 'time', quantity: '30', unit: 'min', source: src }],
      }] },
    },
    places: { '7': { id: '7', name: 'Assembly', kind: 'operation', parentId: null, path: ['Plant'], drivers: [{ id: 'd2', basis: 'hour', label: 'Assembler', amount: '20', currency: 'USD', source: src }] } },
    ...(o.topRuns ? { batches: { top: { runs: '2', units: '10', year: 2026 } } } : {}),
  })
  const product = (m: Model) => ({ id: 'table', name: 'Table', itemId: 'table', versions: [{ version: 1, savedAt: '', note: null, model: m }] }) as any
  it("is counted once, by its own orders: the product's walk leaves it, and it carries its own work under its row", () => {
    const m = at({ topRuns: true })
    const c = carryOf([product(m)], () => 1, '2026-12-09', (_p, id) => (id === 'top' ? 2 : undefined))!
    expect([...c.loads.keys()]).toEqual([1, 2])
    expect(c.loads.get(1)!.hours!.map((h) => h.perOne.toFixed())).toEqual(['1'])
    expect([c.loads.get(2)!.name, c.loads.get(2)!.hours!.map((h) => h.perOne.toFixed())]).toEqual(['Top', ['0.5']])
    // Its cost per Table is unchanged: the Table still carries its Top's work ($20 + $10).
    expect(evaluate(m, 'table', { asOf: '2026-12-09' }).cost).toBe('30')
  })
  it('with no orders of its own, the product carries it as before', () => {
    const c = carryOf([product(at({ topRuns: false }))], () => 1, '2026-12-09', (_p, id) => (id === 'top' ? 2 : undefined))!
    expect([...c.loads.keys()]).toEqual([1])
    // The walk reaches the Top first (its input comes before the step's own time).
    expect(c.loads.get(1)!.hours!.map((h) => h.perOne.toFixed())).toEqual(['0.5', '1'])
  })
})
