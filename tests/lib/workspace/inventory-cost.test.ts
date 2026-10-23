import { describe, expect, it } from 'vitest'
import { buildInventory, type CaseFlowRow } from '@/lib/workspace/inventory'

const flow = (id: number, substance: string, direction: 'input' | 'output', quantity: number | null, unit: string): CaseFlowRow => ({
  flow_id: id,
  component_id: 9,
  substance_id: id,
  substance_name: substance,
  substance_unit: unit,
  flow_type: direction,
  quantity,
  unit,
})

// No engine contributions needed: the cost side does not depend on the run.
const noResult = { component_results: [] } as any

describe('the Inventory row carries its cost (2026-10-22)', () => {
  it('a priced flow: quantity × published rate = amount, with its source', () => {
    const [row] = buildInventory([flow(1, 'Electricity', 'input', 120, 'kWh')], noResult)
    expect(row.cost).toMatchObject({ quantity: 120, unit: 'kWh', rate: 0.0862, short: 'EIA, 2025' })
    expect('amount' in row.cost! && row.cost.amount).toBeCloseTo(10.344, 6)
    expect('url' in row.cost! && row.cost.url).toMatch(/eia\.gov/)
  })

  it('a flow with no published price says why', () => {
    const [row] = buildInventory([flow(2, 'Steel', 'input', 0.8, 'kg')], noResult)
    expect(row.cost).toEqual({ reason: 'no published price for this material: use your purchase price' })
  })

  it('an output, or a flow with no amount yet, is not a cost', () => {
    const rows = buildInventory([flow(3, 'Scrap steel', 'output', 0.1, 'kg'), flow(4, 'Electricity', 'input', null, 'kWh')], noResult)
    expect(rows.map((r) => r.cost)).toEqual([null, null])
  })
})
