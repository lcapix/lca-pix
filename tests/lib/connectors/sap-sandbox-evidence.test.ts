/**
 * MOD-1's gate evidence on SAP's own sandbox (not part of `pnpm test`: it reads the files a sandbox pull kept, which CI
 * does not have). Given the folder of pulled entity files, it measures what counting SAP's exact copies once changes:
 * the repeated keys collapsed or flagged, FG228 at plant 1010 against SAP's standard price, and every product whose cost
 * moves closer to or away from SAP's standard. Materials only: the sandbox's work centres carry no rate.
 *
 *   SAP_SANDBOX_FILES=<folder> SAP_EVIDENCE_OUT=<file.json> npx vitest run tests/lib/connectors/sap-sandbox-evidence.test.ts
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import { readSapDocument, sapDocument } from '@/lib/connectors/sap/odata'
import { bomLinesOnce, sapEntities, sapModel } from '@/lib/connectors/sap/model'
import { evaluate } from '@/lib/model/engine'

const DIR = process.env.SAP_SANDBOX_FILES ?? ''

describe.skipIf(!DIR || !existsSync(DIR))("MOD-1 on SAP's sandbox", () => {
  it('counts what collapsed and what was flagged, FG228 against 27.19 EUR, and which products move closer to or away from SAP', () => {
    const results = readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => ({ read: readSapDocument(sapDocument(JSON.parse(readFileSync(path.join(DIR, f), 'utf8')))!, f) }) as any)
    const e = sapEntities(results)
    // Every BOM in the file, by its header key (the sandbox's lines carry no material or plant).
    const byBom = new Map<string, any[]>()
    for (const l of e.A_BillOfMaterialItem ?? []) {
      const k = ['BillOfMaterialCategory', 'BillOfMaterial', 'BillOfMaterialVariant', 'BillOfMaterialVersion'].map((f) => String(l.fields[f] ?? '')).join('|')
      byBom.set(k, [...(byBom.get(k) ?? []), l])
    }
    let repeatedKeys = 0, collapsedKeys = 0, flaggedKeys = 0
    const collapsedBoms = new Set<string>(), flaggedBoms = new Set<string>()
    for (const [k, lines] of byBom) {
      const count = new Map<string, number>()
      for (const l of lines) { const key = `${l.fields.BillOfMaterialItemNumber}|${l.fields.BillOfMaterialComponent}`; count.set(key, (count.get(key) ?? 0) + 1) }
      const repeated = [...count].filter(([, n]) => n > 1).map(([key]) => key)
      repeatedKeys += repeated.length
      const once = bomLinesOnce(lines)
      const flaggedItems = new Set(once.flagged.map((f) => f.item))
      for (const key of repeated) {
        if (flaggedItems.has(key.split('|')[0])) { flaggedKeys++; flaggedBoms.add(k) } else { collapsedKeys++; collapsedBoms.add(k) }
      }
    }
    const before = sapModel(e, { exactCopiesOnce: false }), after = sapModel(e)
    const asOf = new Date().toISOString().slice(0, 10)
    const cost = (m: ReturnType<typeof sapModel>, id: string) => { try { return new Decimal(evaluate(m.model, id, { asOf }).cost) } catch { return null } }
    const rows: Array<{ material: string; name: string; standard: string; before: string; after: string; moved: 'closer' | 'away' | 'same' }> = []
    for (const [id, sp] of Object.entries(after.standardPrices)) {
      if (!after.model.items[id]?.recipeId) continue
      const b = cost(before, id), a = cost(after, id)
      if (!b || !a) continue
      const std = new Decimal(sp.value)
      const db = b.minus(std).abs(), da = a.minus(std).abs()
      rows.push({ material: id, name: after.model.items[id].name, standard: `${std.toFixed(2)} ${sp.currency}`, before: b.toFixed(2), after: a.toFixed(2), moved: da.lt(db) ? 'closer' : da.gt(db) ? 'away' : 'same' })
    }
    // Like for like (SAP's own convention for one level of a cost estimate): each component at its SAP standard price,
    // made or bought, over the BOM's base. That material cost can never honestly exceed the product's standard price,
    // which adds activities and overhead to it; one that does is counting a part more than once.
    const oneLevel = (m: ReturnType<typeof sapModel>, id: string) => {
      const r = m.model.recipes[m.model.items[id]?.recipeId ?? '']
      if (!r) return null
      let t = new Decimal(0)
      for (const i of r.operations.flatMap((o) => o.inputs)) {
        if (i.kind !== 'component' || i.quantity == null) continue
        const p = m.standardPrices[i.itemId]?.value ?? m.model.items[i.itemId]?.prices[0]?.value
        if (p == null) return null
        t = t.plus(new Decimal(i.quantity).div(r.baseQuantity).times(p))
      }
      return t
    }
    const level: Array<{ material: string; name: string; standard: string; before: string; after: string }> = []
    for (const [id, sp] of Object.entries(after.standardPrices)) {
      const b = oneLevel(before, id), a = oneLevel(after, id)
      if (b && a) level.push({ material: id, name: after.model.items[id]?.name ?? id, standard: sp.value, before: b.toFixed(2), after: a.toFixed(2) })
    }
    const over = (side: 'before' | 'after') => level.filter((x) => new Decimal(x[side]).gt(new Decimal(x.standard).plus('0.005')))
    const fg228Parts = Object.values(after.model.recipes).filter((r) => r.itemId === 'FG228').flatMap((r) => r.operations.flatMap((o) => o.inputs)).map((i) => i.itemId)
    const fg228Res = evaluate(after.model, 'FG228', { asOf })
    const fg228 = rows.find((r) => r.material === 'FG228')
    const out = {
      keys: { repeated: repeatedKeys, collapsed: collapsedKeys, flagged: flaggedKeys, bomsWithRepeats: new Set([...collapsedBoms, ...flaggedBoms]).size, bomsCollapsed: collapsedBoms.size, bomsFlagged: flaggedBoms.size },
      fg228,
      products: { measured: rows.length, closer: rows.filter((r) => r.moved === 'closer').length, away: rows.filter((r) => r.moved === 'away').length, same: rows.filter((r) => r.moved === 'same').length },
      away: rows.filter((r) => r.moved === 'away'),
      closer: rows.filter((r) => r.moved === 'closer'),
      flaggedNotes: after.notes.filter((n) => / is flagged: /.test(n)),
      oneLevel: { measured: level.length, overStandardBefore: over('before').length, overStandardAfter: over('after').length, stillOver: over('after'), fixed: over('before').filter((x) => !over('after').includes(x)).map((x) => `${x.material} ${x.before} -> ${x.after} (standard ${x.standard})`), fg228: level.find((x) => x.material === 'FG228') },
      fg228Inputs: fg228Res.operations.flatMap((o) => o.inputs).map((i) => `${i.itemId} ${i.quantity} ${i.unit} = ${i.cost ?? 'not priced'}${i.made ? ' (made: its own BOM)' : ''}`),
      fg228Parts,
      rawLines: (e.A_BillOfMaterialItem ?? []).length,
    }
    if (process.env.SAP_EVIDENCE_OUT) writeFileSync(process.env.SAP_EVIDENCE_OUT, JSON.stringify(out, null, 2))
    // FG228's nine parts at plant 1010 are 16.75 EUR counted once (1.25 + 0.75 + 1.65 + 0.75 + 1.50 + 2.70 + 0.52 + 1.88 + 5.75), 150.75 nine times.
    expect(out.oneLevel.fg228).toMatchObject({ before: '150.75', after: '16.75', standard: '27.19' })
  })
})
