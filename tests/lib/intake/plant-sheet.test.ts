/**
 * R5 (doc 14): a plant's own routing and parts sheet, kept by hand, is read as what it is. Before R5 the column rules
 * named only Odoo's field labels: a routing sheet was no kind at all, and one plain word Odoo also uses ("Operation")
 * sent it down Odoo's path, which read that column alone. A one-product parts list keeps "Part" as its key, as before.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { profile, toTable, workbookTabs } from '@/lib/intake/table'
import { proposeKind, proposeRoles } from '@/lib/intake/rules'

const BOOK = '/Users/shreyamendi/lca/corpus/base-plant-cc0015/CC0015-routing-parts-simulated.xlsx'
const roleMap = (r: Record<string, { value: string }>) => Object.fromEntries(Object.entries(r).map(([h, p]) => [h, p.value]))
const read = (name: string, csv: string) => {
  const t = toTable(Buffer.from(csv, 'utf8'), name)
  const ps = profile(t)
  const kind = proposeKind(t, ps)
  return { kind: kind.value, roles: roleMap(proposeRoles(t, ps, kind.value)) }
}
const tab = (sheet: string) => workbookTabs(readFileSync(BOOK), 'book.xlsx')!.find((t) => t.sheet === sheet)!.csv

describe.skipIf(!(() => { try { readFileSync(BOOK); return true } catch { return false } })())('a plant\'s own routing and parts sheet (R5)', () => {
  it('its Routing tab is a routing: product, step, operation, work centre and minutes', () => {
    expect(read('Routing.csv', tab('Routing'))).toEqual({
      kind: 'routing',
      roles: { Product: 'product', Step: 'sequence', Operation: 'operation', 'Work centre': 'work_centre', 'Minutes per piece': 'minutes' },
    })
  })
  it('its Parts tab is a parts list by product: each part by name, how much, its unit and the step it is used at', () => {
    expect(read('Parts.csv', tab('Parts'))).toEqual({
      kind: 'bom',
      roles: { Product: 'product', Part: 'name', 'Quantity per piece': 'quantity', Unit: 'unit', 'Used at': 'operation' },
    })
  })
})

describe('what stays as it was', () => {
  it('a one-product list keeps "Part" as its key, saying its values are names when they are', () => {
    const r = read('bom.csv', 'Part,Description,Quantity,Cost\nSTS3250 servo,High-torque servo,14,65.81\nShaft 8mm,Custom shaft,6,9.99\n')
    expect(r.kind).toBe('bom')
    expect(r.roles.Part).toBe('part_number')
  })
  it("Odoo's operations export still goes by Odoo's own labels", () => {
    const r = read('operations.csv', 'Bill of Material/Product/Name,Sequence,Operation,Work Center/Work Center,Duration Computation,Manual Duration,Blocked By/Operation\nTable,10,Assembly,Assembly 1,Set duration manually,60,\n')
    expect(r.kind).toBe('routing')
    expect(r.roles).toMatchObject({ 'Bill of Material/Product/Name': 'product', Operation: 'operation', 'Work Center/Work Center': 'work_centre', 'Manual Duration': 'minutes' })
  })
})
