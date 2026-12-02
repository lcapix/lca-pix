/**
 * Odoo's BOM export has two unit columns (its own export in corpus/erp-odoo has both): "Unit/Unit Name" is what the
 * BOM's quantity makes, "BoM Lines/Unit/Unit Name" is each line's. A line takes its own; the BOM's is the product's
 * declared unit (MOD-2). Before, a line took the BOM's column: a 5 kg line of a 100 L batch read as 5 L.
 */
import { describe, expect, it } from 'vitest'
import { readOdooBoms } from '@/lib/intake/read'
import { odooModel } from '@/lib/intake/map'
import { proposeRoles } from '@/lib/intake/rules'

const H = ['Product/Name', 'Quantity', 'Unit/Unit Name', 'BoM Lines/Component/Name', 'BoM Lines/Quantity', 'BoM Lines/Unit/Unit Name']
const ROLE: Record<string, string> = { 'Product/Name': 'product', Quantity: 'product_quantity', 'Unit/Unit Name': 'unit', 'BoM Lines/Component/Name': 'name', 'BoM Lines/Quantity': 'quantity', 'BoM Lines/Unit/Unit Name': 'unit' }
const roles = Object.fromEntries(Object.entries(ROLE).map(([h, v]) => [h, { value: v }])) as any
const rows = [
  ['Primer', '100', 'L', 'Binder', '60', 'L'],
  ['', '', '', 'Pigment', '5', 'kg'],
].map((cells, i) => ({ row: i + 2, cells: Object.fromEntries(H.map((h, j) => [h, cells[j]])) }))

describe("Odoo's two unit columns", () => {
  const read = readOdooBoms({ sheet: 'Sheet1', headerRow: 1, headers: H, rows } as any, roles, 'bills_of_materials.csv')
  it("each line takes its own unit, and the BOM's is kept as its batch unit (forced red: Pigment read as 5 L)", () => {
    expect(read.lines.map((l) => [l.fields.component, l.fields.unit, l.fields.base_unit])).toEqual([['Binder', 'L', 'L'], ['Pigment', 'kg', 'L']])
  })
  it("the product's recipe is per L", () => {
    const m = odooModel({ boms: { read } as any }, { allocate: 'the first operation' })
    expect(Object.values(m.recipes).map((r: any) => [r.unit, r.baseQuantity])).toEqual([["L", "100"]])
  })
})

describe("Odoo's two unit columns, labelled by the column rules (not by hand)", () => {
  // Before: the rules label the BOM's own unit 'product_unit', which the reader did not read, so a real export's batch
  // unit was lost and every product came out per piece (found building the Stage 2 check's paints, 2026-12-02).
  const table = { sheet: 'Sheet1', headerRow: 1, headers: H, rows } as any
  const proposed = proposeRoles(table, [], 'bom')
  const read = readOdooBoms(table, proposed as any, 'bills_of_materials.csv')
  it("the rules label the BOM's unit product_unit, and the reader keeps it as the batch unit", () => {
    expect([proposed['Unit/Unit Name']?.value, proposed['BoM Lines/Unit/Unit Name']?.value]).toEqual(['product_unit', 'unit'])
    expect(read.lines.map((l) => [l.fields.component, l.fields.unit, l.fields.base_unit])).toEqual([['Binder', 'L', 'L'], ['Pigment', 'kg', 'L']])
    expect(Object.values(odooModel({ boms: { read } as any }, { allocate: 'the first operation' }).recipes).map((r: any) => [r.unit, r.baseQuantity])).toEqual([['L', '100']])
  })
  it('a component with no quantity ("adjust") is kept with none, and named', () => {
    const t = { ...table, rows: [...rows, { row: 4, cells: Object.fromEntries(H.map((h, j) => [h, ['', '', '', 'Thickener', 'adjust', 'g'][j]])) }] }
    const r = readOdooBoms(t, proposeRoles(t, [], 'bom') as any, 'f.csv')
    expect(r.flags.find((f) => f.code === 'no_quantity')?.text).toBe('no quantity stated, so not counted: f.csv row 4: Thickener ("adjust")')
    const recipe: any = Object.values(odooModel({ boms: { read: r } as any }, { allocate: 'the first operation' }).recipes)[0]
    expect(recipe.operations[0].inputs.map((i: any) => [i.label, i.quantity])).toEqual([['Binder', '60'], ['Pigment', '5'], ['Thickener', null]])
  })
})
