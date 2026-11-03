// Column roles and saved-map keys (V2 pilot step 2d), on two real published
// bills of materials: NASA JPL's Open Source Rover parts list, whose headers
// the BOM reader mostly does not know, and its Digi-Key order export
// (tests/fixtures/import/nasa-jpl-osr/README.md).

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import { isBomHeader, structureBom } from '@/lib/ingest/bom'
import { detectRoutingColumns } from '@/lib/ingest/routing'
import { detectEquipmentColumns } from '@/lib/ingest/equipment'
import { readSheet } from '@/lib/ingest/sheet-reader'
import { checkColumnRoles, rolesOf } from '@/lib/ingest/column-roles'
import { headerKey } from '@/lib/ingest/column-maps'
import { money, sum } from '@/lib/exact-money'

const DIR = path.join(__dirname, '..', 'fixtures', 'import', 'nasa-jpl-osr')
const PARTS = readFileSync(path.join(DIR, 'parts_list.csv'))
const DIGIKEY = readFileSync(path.join(DIR, 'digikey_bom.csv'))

// The roles a person gives the parts list at review.
const PARTS_ROLES = {
  'long name': 'description',
  '# req in assy': 'quantity',
  'assembly multiplier': 'multiplier',
  'cost pp': 'unitCost',
  assembly: 'keep',
  link: 'keep',
  'short name': 'ignore',
}

describe('the parts list: headers the BOM reader does not know', () => {
  it('has one recognised header, so the table is found only as the first row', () => {
    expect(readSheet(PARTS, 'parts_list.csv', isBomHeader)).toBeNull()
    const read = readSheet(PARTS, 'parts_list.csv', isBomHeader, undefined, { firstRowIfUnknown: true })!
    expect(read.headers).toEqual(['assembly', 'short name', 'part', 'long name', 'link', 'cost pp', '# req in assy', 'assembly multiplier'])
    expect(read.recognised).toBe(1)
    expect(read.rows).toHaveLength(60)
  })

  it('read by the reader alone: no quantity and no price, every line held and every other column named', () => {
    const read = readSheet(PARTS, 'parts_list.csv', isBomHeader, undefined, { firstRowIfUnknown: true })!
    const pm = structureBom(read.rows, 'parts_list.csv')
    expect(pm.flows).toHaveLength(0)
    expect(pm.costs).toHaveLength(0)
    expect(pm.held).toHaveLength(60)
    expect(pm.held!.every((h) => h.quantity === null && h.reason === 'no_mass')).toBe(true)
    const unmapped = pm.notes.filter((n) => /was read but not mapped/.test(n))
    expect(unmapped).toHaveLength(7)
    expect(pm.columns!.find((c) => c.header === 'part')).toMatchObject({ role: 'part', how: 'name' })
    expect(pm.columns!.find((c) => c.header === 'cost pp')).toMatchObject({ role: '', how: 'none', sample: '$24.99' })
  })

  it('with the roles a person gives: quantity x multiplier, the price per part, the kept columns on each held line', () => {
    const read = readSheet(PARTS, 'parts_list.csv', isBomHeader, undefined, { firstRowIfUnknown: true })!
    const checked = checkColumnRoles('bom', PARTS_ROLES, read.headers)
    expect(checked.ok).toBe(true)
    const pm = structureBom(read.rows, 'parts_list.csv', 'Open Source Rover', { roles: PARTS_ROLES, rolesFrom: 'review' })
    // No weight column: still no material flow, and nothing silently zero.
    expect(pm.flows).toHaveLength(0)
    expect(pm.held).toHaveLength(60)
    // Row 2: the drive wheel, 1 per assembly, 6 assemblies, $24.99.
    const wheel = pm.held![0]
    expect(wheel).toMatchObject({
      substance_text: 'Wasteland Wheel (144mm Diameter, 52mm Width)',
      quantity: 6,
      unit: 'ea',
      kept: { assembly: 'drive wheel', link: 'https://www.gobilda.com/wasteland-wheel-144mm-diameter-52mm-width/' },
    })
    expect(pm.costs[0]).toMatchObject({ amount: 149.94, category: 'material' })
    // 172 parts in all; the file's prices x quantities x multipliers come to
    // $1,330.38 (worked out from the CSV with exact decimals, outside this code).
    expect(pm.held!.reduce((n, h) => n + (h.quantity ?? 0), 0)).toBe(172)
    expect(pm.costs).toHaveLength(60)
    expect(sum(pm.costs.map((c) => money(c.amount)!))!.toFixed(2)).toBe('1330.38')
    // Every column is accounted for: no unmapped note, one for the set-aside column.
    expect(pm.notes.filter((n) => /was read but not mapped/.test(n))).toEqual([])
    expect(pm.notes).toContain('Not read, by your column roles: "short name".')
    expect(pm.columns!.map((c) => [c.header, c.role, c.how])).toEqual([
      ['assembly', 'keep', 'review'],
      ['short name', 'ignore', 'review'],
      ['part', 'part', 'name'],
      ['long name', 'description', 'review'],
      ['link', 'keep', 'review'],
      ['cost pp', 'unitCost', 'review'],
      ['# req in assy', 'quantity', 'review'],
      ['assembly multiplier', 'multiplier', 'review'],
    ])
  })
})

describe('the Digi-Key order: a different header row', () => {
  it('is read by the reader on its own, with its other columns named', () => {
    const read = readSheet(DIGIKEY, 'digikey_bom.csv', isBomHeader)!
    expect(read.headers[0]).toBe('Index') // the byte-order mark is not part of the header
    const pm = structureBom(read.rows, 'digikey_bom.csv')
    expect(pm.costs).toHaveLength(34)
    expect(sum(pm.costs.map((c) => money(c.amount)!))!.toFixed(2)).toBe('90.80')
    const unmapped = pm.notes.filter((n) => /was read but not mapped/.test(n)).map((n) => n.match(/"([^"]+)"/)![1])
    expect(unmapped).toEqual(['Index', 'Manufacturer Part Number', 'Customer Reference', 'Available', 'Backorder', 'Extended Price USD'])
  })

  it('has another key than the parts list, so the parts list map is not used on it', () => {
    const parts = readSheet(PARTS, 'parts_list.csv', isBomHeader, undefined, { firstRowIfUnknown: true })!
    const digikey = readSheet(DIGIKEY, 'digikey_bom.csv', isBomHeader)!
    expect(headerKey(parts.headers)).not.toBe(headerKey(digikey.headers))
    expect(headerKey(parts.headers)).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('headerKey', () => {
  it('is the same header row whatever its case and spacing, and another one in another order', () => {
    expect(headerKey(['Cost pp ', '# Req  in Assy'])).toBe(headerKey(['cost pp', '# req in assy']))
    expect(headerKey(['a', 'b'])).not.toBe(headerKey(['b', 'a']))
    expect(headerKey(['Qty'])).not.toBe(headerKey(['Quantity']))
  })
})

describe('checkColumnRoles', () => {
  const headers = ['a', 'b', 'c']
  it('refuses a column the file does not have, a role the reader does not have, and one field twice', () => {
    expect(checkColumnRoles('bom', { z: 'quantity' }, headers)).toMatchObject({ ok: false })
    expect(checkColumnRoles('bom', { a: 'seq' }, headers)).toMatchObject({ ok: false })
    expect(checkColumnRoles('bom', { a: 'quantity', b: 'quantity' }, headers)).toMatchObject({ ok: false })
    expect(checkColumnRoles('bom', ['quantity'], headers)).toMatchObject({ ok: false })
  })
  it('takes keep and ignore on any number of columns', () => {
    expect(checkColumnRoles('bom', { a: 'keep', b: 'keep', c: 'ignore' }, headers)).toMatchObject({ ok: true })
  })
  it('offers each reader its own fields, then keep and ignore', () => {
    expect(rolesOf('routing').map(([v]) => v)).toContain('workCenter')
    expect(rolesOf('routing').map(([v]) => v)).not.toContain('unitCost')
    expect(rolesOf('equipment').slice(-2).map(([v]) => v)).toEqual(['keep', 'ignore'])
  })
})

describe('roles come before the readers own guesses', () => {
  it('routing: a named column takes the field, and a set-aside column is never guessed', () => {
    const cols = detectRoutingColumns(['Op', 'Operation', 'Machine', 'Run'], [], {}, { Machine: 'workCenter', Run: 'ignore' })
    expect(cols.workCenter).toBe('Machine')
    expect(cols.runHrs).toBeUndefined()
    expect(cols.machineHrs).toBeUndefined()
  })
  it('equipment: a person can name the power column', () => {
    const cols = detectEquipmentColumns(['Station', 'Nameplate (W)', 'Size'], { Size: 'power', 'Nameplate (W)': 'keep' })
    expect(cols).toMatchObject({ workCenter: 'Station', power: 'Size' })
  })
})
