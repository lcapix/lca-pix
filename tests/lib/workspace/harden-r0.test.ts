/**
 * Doc 14, R0: the faults fixed while locking and cutting V2. Each test is the fault as it was seen in the 2026-12-07
 * run-through, and what the screen says now.
 */
import { describe, expect, it } from 'vitest'
import { oneUnit } from '@/lib/ui/format'
import { startSteps } from '@/lib/home/workspace-home'
import { chooseWithin, type PlanOption } from '@/lib/workspace/plan'

describe('fault 7: one of a unit', () => {
  it.each([
    ['pieces', 'piece'], ['Pieces', 'piece'], ['pcs', 'piece'], ['units', 'unit'], ['tons', 'ton'], ['square feet', 'square foot'],
    ['piece', 'piece'], ['kg', 'kg'], ['thousand feet', 'thousand feet'], ['code 7', 'code 7'],
  ])('%s reads as "per %s"', (unit, one) => expect(oneUnit(unit)).toBe(one))
  it('no unit reads as "per unit"', () => expect(oneUnit(null)).toBe('unit'))
})

describe('fault 2: Home ticks off a saved grid region', () => {
  const ws = (over: any) => ({ files: [], products: [], site: {}, ...over }) as any
  it('an empty company has three steps to do', () => {
    expect(startSteps(ws({})).map((s) => s.done)).toEqual([null, null, null])
  })
  it('a saved region is done, with the region named; the bills and the log are still to do', () => {
    const steps = startSteps(ws({ facility: { id: 1, name: 'Main site', region: 'SRVC' } }))
    expect(steps[1].done).toBe('the site is in grid region SRVC')
    expect(steps[0].done).toBeNull()
    expect(steps[2].done).toBeNull()
  })
  it('a production log read is done, counted by product', () => {
    const made = [{ name: 'Frames', quantity: '640000', unit: 'pieces', year: 2024, row: 'r1' }, { name: 'Frames', quantity: '1', unit: 'pieces', year: 2023, row: 'r2' }]
    expect(startSteps(ws({ site: { made } }))[2].done).toBe('production read for 1 product')
  })
})

describe('fault 5: a cut with no cost given is never weighed as free', () => {
  const opt = (id: string, cost: string | null, saves: string, kg: string): PlanOption => ({
    id, number: null, name: id, nameSource: null, arc: null, status: 'proposed', touches: 'site', cost, savesPerYear: saves, oneTime: null,
    avoidsTPerYear: (Number(kg) / 1000).toFixed(3), avoidsKgPerYear: kg, payback: null, costPerTonne: null,
    npv: cost == null ? null : String(Number(saves) * 5 - Number(cost)), saved: { kwh: '0', kwMonths: '0', mmbtu: '0' },
    source: 'test', row: null, inService: null, lines: [], effect: { site: null, forecast: null, product: [] }, spent: '0.00', committed: '0.00',
  } as any)
  const options = [opt('a', '100.00', '50.00', '1000'), opt('b', null, '9000.00', '21761.911'), opt('c', '400.00', '300.00', '2000')]
  it.each(['money', 'carbon', 'npv'] as const)('ranked by %s, the chooser leaves the costless cut out', (by) => {
    const { best, next } = chooseWithin(options, '1000', by)
    expect(best?.ids).toEqual(['a', 'c'])
    expect(best?.cost).toBe('500.00')
    expect(next?.ids ?? []).not.toContain('b')
  })
  it('the costless cut alone fits no budget choice', () => {
    expect(chooseWithin([options[1]], '1000000', 'carbon').best).toBeNull()
  })
})
