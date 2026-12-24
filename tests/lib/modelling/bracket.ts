/** The painted bracket of docs/testing/v2-sprint/T3-hand.md. Its prices and factors are made up for the arithmetic. */
import type { Model } from '@/lib/model/types'
import type { Product } from '@/lib/workspace/types'

const src = { label: 'made up for a test', kind: 'typed' as const }
const item = (id: string, name: string, category: any, unit: string, price: string, factor: string) => ({ id, name, category, prices: [{ value: price, perUnit: unit, source: src }], factors: [{ value: factor, perUnit: unit, source: src, rule: 'industry' as const }] })
const line = (id: string, itemId: string, label: string, kind: any, quantity: string, unit: string) => ({ id, itemId, label, kind, quantity, unit, source: src })
export const bracketModel = (): Model => ({
  items: {
    BR: { id: 'BR', name: 'Painted bracket', category: 'made', recipeId: 'r', prices: [], factors: [] },
    steel: item('steel', 'Steel sheet', 'material', 'kg', '2.40', '2.1'), power: item('power', 'Electricity', 'energy', 'kWh', '0.12', '0.35'),
    paint: item('paint', 'Paint', 'material', 'kg', '9.00', '3.2'), carton: item('carton', 'Carton', 'material', 'kg', '3.25', '0.9'),
  } as any,
  recipes: { r: { id: 'r', itemId: 'BR', version: '1', baseQuantity: '1', unallocated: [], operations: [
    { id: 'cut', seq: 10, name: 'Cut', inputs: [line('l-steel', 'steel', 'Steel sheet', 'component', '1.5', 'kg'), line('l-power', 'power', 'Electricity', 'driver', '0.8', 'kWh')] },
    { id: 'paintstep', seq: 20, name: 'Paint', inputs: [line('l-paint', 'paint', 'Paint', 'component', '0.05', 'kg')] },
    { id: 'pack', seq: 30, name: 'Pack', inputs: [line('l-carton', 'carton', 'Carton', 'component', '0.2', 'kg')] },
  ] } } as any,
})
export const bracket = (): Product => ({ id: 'bracket', name: 'Painted bracket', itemId: 'BR', versions: [{ version: 1, savedAt: '2026-12-01T00:00:00Z', note: '', model: bracketModel() }], draft: [], positions: {}, files: [], answers: {} })
