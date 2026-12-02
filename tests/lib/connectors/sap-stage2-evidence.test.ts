/**
 * Stage 2b's evidence on SAP's own sandbox (not part of `pnpm test`: it reads the pulled files, which CI does not have).
 * MOD-3: a made part used by the kg (Anode Slurry in the Battery Pack) is counted in its own unit. MOD-7: the gate on
 * every finished product (made, in no other BOM): how many pass, warn, fail or are not checked, and CE900, whose parts
 * weigh about a hundred times the bike (1,534.8 kg for 15.3 kg, worked in the stage 1 audit).
 *
 *   SAP_SANDBOX_FILES=<folder> SAP_EVIDENCE_OUT=<file.json> npx vitest run tests/lib/connectors/sap-stage2-evidence.test.ts
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import { readSapDocument, sapDocument } from '@/lib/connectors/sap/odata'
import { sapEntities, sapModel } from '@/lib/connectors/sap/model'
import { evaluate } from '@/lib/model/engine'
import type { ProductResult } from '@/lib/model/types'
import { productVerdict as plausibility } from '@/lib/checks/verdict'

const DIR = process.env.SAP_SANDBOX_FILES ?? ''

describe.skipIf(!DIR || !existsSync(DIR))("stage 2b on SAP's sandbox", () => {
  const results = DIR ? readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => ({ read: readSapDocument(sapDocument(JSON.parse(readFileSync(path.join(DIR, f), 'utf8')))!, f) }) as any) : []
  const m = DIR ? sapModel(sapEntities(results)) : (null as any)

  it('MOD-3: Anode Slurry is counted in the Battery Pack by the kg, at 13.2646 EUR a kg', () => {
    const rows: Array<{ product: string; label: string; unit: string; madeQuantity: string | null; perKg: string | null; cost: string | null; notCounted: string[] }> = []
    const walk = (res: ProductResult, product: string) => {
      for (const i of res.operations.flatMap((o) => o.inputs)) {
        if (i.made) {
          if (/slurry/i.test(i.label)) rows.push({ product, label: i.label, unit: i.made.unit, madeQuantity: i.madeQuantity ?? null, perKg: i.made.cost, cost: i.cost, notCounted: i.notCounted })
          walk(i.made, product)
        }
      }
    }
    for (const r of Object.values(m.model.recipes) as any[]) {
      const name = m.model.items[r.itemId].name
      if (!/battery/i.test(name)) continue
      try { walk(evaluate(m.model, r.itemId, { asOf: '2026-12-01' }), name) } catch { /* named by the products list */ }
    }
    console.log('MOD-3 slurries', JSON.stringify(rows, null, 1))
    const anode = rows.find((r) => /anode/i.test(r.label))!
    expect([anode.unit, new Decimal(anode.perKg!).toDecimalPlaces(4).toFixed(), anode.notCounted]).toEqual(['kg', '13.2646', []])
  })

  it('MOD-7: the gate on every finished product, CE900 failing with no number', () => {
    const used = new Set((Object.values(m.model.recipes) as any[]).flatMap((r) => [...r.operations.flatMap((o: any) => o.inputs), ...r.unallocated].map((i: any) => i.itemId)))
    const finished = [...new Set((Object.values(m.model.recipes) as any[]).map((r) => r.itemId))].filter((id) => !used.has(id))
    const count: Record<string, number> = {}, warn = { routing: 0, tie: 0 }, out: any[] = []
    for (const id of finished) {
      let res: ProductResult
      try { res = evaluate(m.model, id, { asOf: '2026-12-01' }) } catch { count['cannot be computed'] = (count['cannot be computed'] ?? 0) + 1; continue }
      const std = m.standardPrices[id]
      const g = plausibility(res, m.model, m.model.items[id].name, std ? { cost: Number(std.value), ref: std.ref } : null)
      count[g.mass.status] = (count[g.mass.status] ?? 0) + 1
      if (g.warnings.some((w) => w.startsWith('No routing'))) warn.routing++
      if (g.warnings.some((w) => w.startsWith("The company's own cost"))) warn.tie++
      out.push({ id, name: m.model.items[id].name, unit: res.unit, status: g.mass.status, partsKg: g.mass.partsKg, productKg: g.mass.productKg, said: g.mass.said, warnings: g.warnings })
    }
    console.log('MOD-7 finished products', finished.length, JSON.stringify(count), JSON.stringify(warn))
    const ce = out.find((x) => x.id === 'FG-MZ-FG-CE900')
    console.log('CE900', JSON.stringify(ce))
    if (process.env.SAP_EVIDENCE_OUT) writeFileSync(process.env.SAP_EVIDENCE_OUT, JSON.stringify({ count, warn, products: out }, null, 2))
    expect([ce.status, ce.partsKg, ce.productKg]).toEqual(['fails', '1534.8', '15.348'])
  })
})
