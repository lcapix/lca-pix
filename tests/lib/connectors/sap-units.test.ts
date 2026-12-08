/**
 * MOD-2 on SAP: a BOM header's base unit is the product's declared unit (Paint Purple CH_C_001 is BOM 00000440, 200 L
 * at plant 1010, so it is costed per L), and a material's net weight is per one of its base unit: a density for a
 * material kept in litres, a piece's weight for a counted one, nothing for one kept in kg (a kg weighs a kg).
 *
 * The last block reads the sandbox pull (SAP_SANDBOX_FILES=<folder>), as the MOD-1 evidence does: Paint Purple is
 * 43,020.00 EUR for 200 L, 215.10 EUR per L, and PRIMAR500 is 163.75 EUR for 100 L, both worked by hand from the files.
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import { readSapDocument, sapDocument } from '@/lib/connectors/sap/odata'
import { sapEntities, sapModel } from '@/lib/connectors/sap/model'
import { evaluate } from '@/lib/model/engine'

const result = (entity: string, records: Array<Record<string, unknown>>) => ({ read: readSapDocument({ service: 'S', entity, records }, `${entity}.json`) }) as any

describe('units from SAP (MOD-2)', () => {
  const head = { BillOfMaterial: '00000001', BillOfMaterialCategory: 'M', BillOfMaterialVariant: '1', BillOfMaterialVersion: '', Material: 'PAINT', Plant: '1010', BillOfMaterialVariantUsage: '1', BOMHeaderQuantityInBaseUnit: '200', BOMHeaderBaseUnit: 'L' }
  const line = (node: string, comp: string, qty: string, unit: string) => ({ BillOfMaterialItemUUID: node, BillOfMaterialCategory: 'M', BillOfMaterial: '00000001', BillOfMaterialVariant: '1', BillOfMaterialVersion: '', BillOfMaterialItemNodeNumber: node, BillOfMaterialComponent: comp, BillOfMaterialItemQuantity: qty, BillOfMaterialItemUnit: unit, BillOfMaterialItemCategory: 'L', ValidityStartDate: '/Date(1136073600000)/', ValidityEndDate: '/Date(253402214400000)/' })
  const m = sapModel(sapEntities([
    result('A_BillOfMaterial', [head]),
    result('A_BillOfMaterialItem', [line('1', 'BINDER', '100', 'L'), line('2', 'PIGMENT', '40', 'KG'), line('3', 'CAN', '200', 'PC')]),
    result('A_Product', [
      { Product: 'PAINT', BaseUnit: 'L', NetWeight: '1.3', WeightUnit: 'KG' },
      { Product: 'BINDER', BaseUnit: 'L', NetWeight: '1.1', WeightUnit: 'KG' },
      { Product: 'PIGMENT', BaseUnit: 'KG', NetWeight: '25', WeightUnit: 'KG' },
      { Product: 'CAN', BaseUnit: 'PC', NetWeight: '0.05', WeightUnit: 'KG' },
    ]),
  ]))

  it('the header unit is the recipe unit, and the product is evaluated per L', () => {
    expect(Object.values(m.model.recipes).map((r: any) => [r.unit, r.baseQuantity])).toEqual([['L', '200']])
    expect(evaluate(m.model, 'PAINT', { asOf: '2026-12-01' }).unit).toBe('L')
  })
  it("a material kept in litres states a density; in kg nothing; a piece its weight (forced red: PIGMENT's 25 kg was a piece weight)", () => {
    const it_ = m.model.items
    expect([it_.PAINT.densityKgPerL, it_.BINDER.densityKgPerL, it_.PIGMENT.densityKgPerL ?? null, it_.PIGMENT.weightKg ?? null, it_.CAN.weightKg]).toEqual(['1.3', '1.1', null, null, '0.05'])
    expect(it_.BINDER.densitySource?.label).toMatch(/net weight 1.1 KG per 1 L/)
    expect(evaluate(m.model, 'PAINT', { asOf: '2026-12-01' }).ownMassKg).toBe('1.3')
  })
})

describe('fault 22 (doc 14, R1): a product master of placeholder weights', () => {
  const head = { BillOfMaterial: '00000001', BillOfMaterialCategory: 'M', BillOfMaterialVariant: '1', BillOfMaterialVersion: '', Material: 'TABLE', Plant: 'P', BillOfMaterialVariantUsage: '1', BOMHeaderQuantityInBaseUnit: '1', BOMHeaderBaseUnit: 'PC' }
  const line = (node: string, comp: string, qty: string) => ({ BillOfMaterialItemUUID: node, BillOfMaterialCategory: 'M', BillOfMaterial: '00000001', BillOfMaterialVariant: '1', BillOfMaterialVersion: '', BillOfMaterialItemNodeNumber: node, BillOfMaterialComponent: comp, BillOfMaterialItemQuantity: qty, BillOfMaterialItemUnit: 'PC', BillOfMaterialItemCategory: 'L', ValidityStartDate: '/Date(1136073600000)/', ValidityEndDate: '/Date(253402214400000)/' })
  const build = (weights: Record<string, string>) => sapModel(sapEntities([
    result('A_BillOfMaterial', [head]),
    result('A_BillOfMaterialItem', [line('1', 'LEG', '4'), line('2', 'TOP', '1'), line('3', 'SCREW', '10')]),
    result('A_Product', Object.entries(weights).map(([Product, NetWeight]) => ({ Product, BaseUnit: 'PC', NetWeight, WeightUnit: 'KG' }))),
  ]))
  it("most materials at 0 or 0.01 kg: no weight is taken from any, and the product says why (Odoo's demo, in SAP's layout)", () => {
    const m = build({ TABLE: '0.01', LEG: '0.01', TOP: '0.01', SCREW: '0.01' })
    expect(['TABLE', 'LEG', 'TOP', 'SCREW'].map((k) => m.model.items[k].weightKg ?? null)).toEqual([null, null, null, null])
    expect(JSON.stringify(m)).toMatch(/SAP's product master gives 4 of 4 materials a weight of 0 or 0\.01 kg: placeholders, not weights/)
  })
  it('real weights, one of them small (a screw at 0.004 kg), are kept: placeholders are most of the master, not one light part', () => {
    const m = build({ TABLE: '12.5', LEG: '1.8', TOP: '4.2', SCREW: '0.004' })
    expect(['TABLE', 'LEG', 'TOP', 'SCREW'].map((k) => m.model.items[k].weightKg ?? null)).toEqual(['12.5', '1.8', '4.2', '0.004'])
    expect(JSON.stringify(m)).not.toMatch(/placeholders, not weights/)
  })
})

const DIR = process.env.SAP_SANDBOX_FILES ?? ''
describe.skipIf(!DIR || !existsSync(DIR))("MOD-2 on SAP's sandbox", () => {
  it('Paint Purple is 215.10 EUR per L and PRIMAR500 1.6375 EUR per L, as worked by hand from the pulled files', () => {
    const results = readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => ({ read: readSapDocument(sapDocument(JSON.parse(readFileSync(path.join(DIR, f), 'utf8')))!, f) }) as any)
    const m = sapModel(sapEntities(results))
    const paint = evaluate(m.model, 'CH_C_001', { asOf: '2026-12-01' })
    const primer = evaluate(m.model, 'PRIMAR500', { asOf: '2026-12-01' })
    expect([paint.unit, new Decimal(paint.cost).toFixed(2)]).toEqual(['L', '215.10'])
    expect([primer.unit, new Decimal(primer.cost).toFixed(4)]).toEqual(['L', '1.6375'])
  })
})
