import { describe, expect, it, vi } from 'vitest'
import { FLOW_COST_SOURCE, flowCostAction, refreshFlowCosts, type Exec } from '@/lib/costs/flow-costs'
import { FROM_FLOWS } from '@/lib/costs/from-flows'

describe('which costs follow the flows (2026-10-22)', () => {
  it('a cost built from the flows is worked out again, or cleared when no flow prices', () => {
    expect(flowCostAction('1.2', { rate_code: FROM_FLOWS }, '3.4')).toBe('write')
    expect(flowCostAction('1.2', { rate_code: FROM_FLOWS }, null)).toBe('clear')
  })

  it('an empty cost with no basis is filled when the flows price', () => {
    expect(flowCostAction(null, null, '3.4')).toBe('write')
    expect(flowCostAction(null, null, null)).toBe('keep')
  })

  it('a cost under a cent is stored as it is (the columns keep eight places since migrate-201); only zero is no price', () => {
    expect(flowCostAction(null, null, '0.00040000')).toBe('write')
    expect(flowCostAction('0.03', { rate_code: FROM_FLOWS }, '0.00040000')).toBe('write')
    expect(flowCostAction(null, null, '0.00000000')).toBe('keep')
    expect(flowCostAction('0.03', { rate_code: FROM_FLOWS }, '0.00000000')).toBe('clear')
  })

  it('a typed, looked-up or document-stated cost is never overwritten', () => {
    expect(flowCostAction('9.99', { rate_code: null }, '3.4')).toBe('keep') // entered
    expect(flowCostAction('9.99', { rate_code: 'electricity' }, '3.4')).toBe('keep') // looked up
    expect(flowCostAction('48194', null, '40243.22')).toBe('keep') // stated by a document (no basis)
  })
})

describe('refreshFlowCosts', () => {
  const run = (rows: { flows: any[]; step: any; bases: any[] }) => {
    const calls: Array<[string, unknown[]]> = []
    const exec: Exec = vi.fn(async (sql: string, params: unknown[]) => {
      calls.push([sql, params])
      if (/FROM flows f/.test(sql)) return rows.flows
      if (/SELECT material_cost, energy_cost/.test(sql)) return [rows.step]
      if (/FROM component_cost_basis/.test(sql)) return rows.bases
      return []
    })
    return { exec, calls }
  }

  it('fills an empty energy cost from 120 kWh at the published EIA price, and leaves a typed material cost', async () => {
    const { exec, calls } = run({
      flows: [
        { flow_id: 1, substance_name: 'Electricity', flow_type: 'input', quantity: '120', unit: 'kWh' },
        { flow_id: 2, substance_name: 'Aluminum', flow_type: 'input', quantity: '2', unit: 'kg' },
      ],
      step: { material_cost: '5.00', energy_cost: null },
      bases: [{ cost_kind: 'material', rate_code: null }],
    })
    const changed = await refreshFlowCosts(exec, 9, 42)
    // Exact: 120 x 0.0862 is 10.344 (a float makes it 10.344000000000001).
    expect(changed).toEqual([{ kind: 'energy', action: 'write', amount: '10.34400000' }])
    const set = calls.find(([sql]) => /UPDATE component SET energy_cost/.test(sql))!
    expect(set[1]).toEqual(['10.34400000', 9])
    const basis = calls.find(([sql]) => /INSERT INTO component_cost_basis/.test(sql))!
    expect(basis[1]).toEqual(expect.arrayContaining([9, 'energy', FROM_FLOWS, FLOW_COST_SOURCE, 42]))
    expect(calls.some(([sql]) => /SET material_cost/.test(sql))).toBe(false)
  })

  it('clears a flow-built cost when its last priced flow is gone', async () => {
    const { exec, calls } = run({
      flows: [],
      step: { material_cost: null, energy_cost: '10.34' },
      bases: [{ cost_kind: 'energy', rate_code: FROM_FLOWS }],
    })
    expect(await refreshFlowCosts(exec, 9, 42)).toEqual([{ kind: 'energy', action: 'clear', amount: null }])
    expect(calls.some(([sql]) => /UPDATE component SET energy_cost = NULL/.test(sql))).toBe(true)
    expect(calls.some(([sql]) => /DELETE FROM component_cost_basis/.test(sql))).toBe(true)
  })

  it('writes nothing when the flow-built cost is already right', async () => {
    const { exec, calls } = run({
      flows: [{ flow_id: 1, substance_name: 'Electricity', flow_type: 'input', quantity: '100', unit: 'kWh' }],
      step: { material_cost: null, energy_cost: '8.62000000' },
      bases: [{ cost_kind: 'energy', rate_code: FROM_FLOWS }],
    })
    expect(await refreshFlowCosts(exec, 9, 42)).toEqual([])
    expect(calls.some(([sql]) => /^UPDATE|^INSERT|^DELETE/m.test(sql.trim()))).toBe(false)
  })
})
