/** The short calculator against the hand answer in docs/testing/v2-sprint/T5.md, written before it ran. */
import { describe, expect, it } from 'vitest'
import { calculate, CalcError, MATERIALS } from '@/lib/suppliers/calculator'

const STEEL = 'a591c53f-ce67-41da-b0c1-65b6d91a1a43', PP = '2e8facf6-46aa-4ddb-95de-a4e2a00eb2bb'
const factor = async (id: string) => ({ [STEEL]: '1.55114872', [PP]: '2.05635908' })[id] ?? null
const HAND = {
  units: '10,000', kwh: '12000', grid: 'SRVC', fuel: 'naturalGas', fuelAmount: '800', fuelUnit: 'therm',
  materials: [{ id: STEEL, kg: '5500' }, { id: PP, kg: '250' }], complete: true,
}

describe('the short calculator', () => {
  it('gives the hand answer to the last digit', async () => {
    const r = await calculate(HAND, factor)
    expect(r.lines.map((l) => l.kg)).toEqual(['3228.05178966732', '4249.144', '8531.31796', '514.08977'])
    expect(r.totalKg).toBe('16522.60351966732')
    expect(r.perUnit).toBe('1.652260351966732')
    expect(r.complete).toBe(true)
  })
  it('is partial when the supplier says something is not listed, or lists no material', async () => {
    expect((await calculate({ ...HAND, materials: [HAND.materials[0]], complete: false }, factor)).complete).toBe(false)
    expect((await calculate({ ...HAND, materials: [] }, factor)).complete).toBe(false)
  })
  it('never fills in what was not said', async () => {
    const refuse = (p: object) => expect(calculate({ ...HAND, ...p }, factor)).rejects.toBeInstanceOf(CalcError)
    await refuse({ units: '0' }); await refuse({ units: '' }); await refuse({ kwh: '' }); await refuse({ kwh: '-5' }); await refuse({ kwh: '1e9' })
    await refuse({ grid: '' }); await refuse({ grid: 'other', gridFactor: '0.4' }); await refuse({ grid: 'other', gridFactor: '400', gridSource: 'National report' })
    await refuse({ fuel: undefined }); await refuse({ fuelUnit: 'gal' }); await refuse({ complete: undefined })
    await refuse({ materials: [HAND.materials[0], HAND.materials[0]] }); await refuse({ materials: [{ id: 'made-up', kg: '1' }] })
    await refuse({ materials: [{ id: MATERIALS[3].id, kg: '1' }] })
  })
  it('takes a grid factor from outside the United States only with where it is printed', async () => {
    const r = await calculate({ ...HAND, grid: 'other', gridFactor: '0.4', gridSource: 'National grid report, table 2' }, factor)
    expect(r.lines[0].kg).toBe('4800'); expect(r.gridSource).toBe('National grid report, table 2')
  })
})
