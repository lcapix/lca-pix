/**
 * Odoo 19's demo company, from its own exports (corpus/erp-odoo, made
 * 2026-11-13 with Odoo's export): BOMs with the operation that consumes each
 * line, operations with work centre and minutes, work centres at BLS-cited
 * rates. Product costs are the demo's placeholders, used only to show a cost
 * roll against Odoo's stored standard cost; there is no carbon (weights are
 * 0.01 kg placeholders and no product names a material).
 *
 * Rules (the reader follows the same ones in stage C): a line that names no
 * operation is consumed at the item's first operation, as ERPs do (counted,
 * and asked about); a BOM with no operations at all gets one step, "no
 * routing in the record", so its lines still count.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { Input, Item, Model, Operation, Recipe, Source } from '@/lib/model/types'
import { csvRows } from './rover'

const DIR = path.join(process.env.ANSWERS_CORPUS_DIR ?? path.resolve(process.cwd(), '..', 'corpus'), 'erp-odoo')
const read = (f: string) => csvRows(readFileSync(path.join(DIR, f), 'utf8').replace(/^﻿/, ''))
const odoo = (what: string): Source => ({ label: `Odoo 19 demo company export, ${what}`, kind: 'record' })
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-')

export interface OdooCase {
  model: Model
  /** Odoo's stored standard cost of each made item (the demo's placeholder), to compare with the roll. */
  storedCost: Record<string, string>
}

export function odooModel(): OdooCase {
  const products = read('products.csv')
  const boms = read('bills_of_materials.csv')
  const ops = read('operations.csv')
  const centres = read('work_centers.csv')

  const items: Record<string, Item> = {}
  const storedCost: Record<string, string> = {}
  const itemFor = (name: string): Item => {
    const id = slug(name)
    if (!items[id]) {
      const p = products.find((x) => x['Name'] === name)
      items[id] = {
        id, name, category: 'part', perPurchase: '1',
        prices: p ? [{ value: p['Cost'], perUnit: 'piece', source: odoo(`product cost of ${name} (demo placeholder)`) }] : [],
        factors: [],
      }
      if (p) storedCost[id] = p['Cost']
    }
    return items[id]
  }
  for (const c of centres) {
    const id = `wc-${slug(c['Work Center'])}`
    items[id] = {
      id, name: `${c['Work Center']} time`, category: 'labour',
      prices: [{ value: c['Cost per hour'], perUnit: 'h', source: { label: `${c['Work Center']} cost per hour: BLS OEWS May 2025 wage x ECEC June 2026 load, set in the Odoo company 2026-11-13 (corpus SOURCES.md)`, kind: 'published', year: 2025 } }],
      factors: [],
    }
  }

  // Odoo's export: a BOM's first line sits on its header row; the rest follow on rows with the BOM columns blank.
  const parsed: Array<{ product: string; quantity: string; lines: Array<{ component: string; quantity: string; unit: string; operation: string; row: number }> }> = []
  boms.forEach((r, i) => {
    if (r['Product/Name']) parsed.push({ product: r['Product/Name'], quantity: r['Quantity'], lines: [] })
    const bom = parsed[parsed.length - 1]
    if (bom && r['BoM Lines/Component/Name'])
      bom.lines.push({ component: r['BoM Lines/Component/Name'], quantity: r['BoM Lines/Quantity'], unit: r['BoM Lines/Unit/Unit Name'], operation: r['BoM Lines/Consumed in Operation/Operation'], row: i + 2 })
  })

  const recipes: Record<string, Recipe> = {}
  const seen = new Map<string, number>()
  for (const bom of parsed) {
    const made = itemFor(bom.product)
    const n = (seen.get(made.id) ?? 0) + 1
    seen.set(made.id, n)
    const rid = `${made.id}-bom${n}`
    if (n === 1) made.recipeId = rid
    made.category = 'made'
    const operations: Operation[] = ops
      .filter((o) => o['Bill of Material/Product/Name'] === bom.product)
      .map((o) => ({
        id: `${rid}-${slug(o['Operation'])}`, seq: Number(o['Sequence']), name: o['Operation'], workCentre: o['Work Center/Work Center'], group: o['Work Center/Work Center'],
        inputs: [{ id: `${rid}-${slug(o['Operation'])}-time`, itemId: `wc-${slug(o['Work Center/Work Center'])}`, label: `${o['Work Center/Work Center']} time`, kind: 'driver', quantity: o['Manual Duration'], unit: 'min', source: odoo(`operations.csv ${bom.product} / ${o['Operation']}, manual duration`) } as Input],
      }))
    const unallocated: Input[] = []
    const routed = operations.length > 0
    if (!routed) operations.push({ id: `${rid}-no-routing`, seq: 10, name: 'No routing in the record', remark: 'Odoo holds no operation for this BOM', inputs: [] })
    const first = [...operations].sort((a, b) => a.seq - b.seq)[0]
    for (const l of bom.lines) {
      const named = l.operation ? operations.find((o) => o.name === l.operation) : undefined
      const input: Input = {
        id: `${rid}-row${l.row}`, itemId: itemFor(l.component).id, label: l.component, kind: 'component',
        quantity: l.quantity, unit: 'piece', source: odoo(`bills_of_materials.csv row ${l.row}`),
        placed: named || !routed ? 'named' : 'first-operation',
      }
      if (l.operation && !named) unallocated.push(input) // names an operation this item does not have
      else (named ?? first).inputs.push(input)
    }
    // Only the first BOM of an item is its recipe here (Odoo's Drawer has two; stage C asks which is in force).
    if (n === 1) recipes[rid] = { id: rid, itemId: made.id, version: `Odoo BOM ${n}`, baseQuantity: bom.quantity, operations, unallocated }
  }
  return { model: { items, recipes }, storedCost }
}
