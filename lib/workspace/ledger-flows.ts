/**
 * The Site ledger's database half (lib/workspace/ledger.ts is the pure half): the figures the Plant map shows for the
 * year, read the same way (lib/plant/map.ts plantModel): each place's pool, practical capacity and rate, and the hours
 * its steps use (capacityFigure), with each product's hours at a pool's rate; what the steps carry of the bills, by
 * product; and the files a profit and loss splits its lines in (a payroll or asset list), each line with where a person
 * placed it. Loaded late by the books hooks (lib/workspace/sql.ts), as the map is: the plant modules read the workspace.
 */
import Decimal from 'decimal.js'
import type { PoolConnection } from '@/lib/db'
import { capacities, capacityFigure, poolsByPlace } from '@/lib/plant/pools'
import { POOL_RATE } from '@/lib/plant/edit'
import { carryOf, placesOf } from '@/lib/plant/carry'
import { placeRows } from '@/lib/plant/places'
import { purchaseStatus, type PurchaseLine } from '@/lib/items/purchase-prices'
import { purchasedItems } from '@/lib/items/purchase-lines'
import { inYear, placedLines, readSpendFiles } from './books-year'
import { fileState } from './files'
import type { LedgerFlows, LedgerOtherFile, LedgerOtherLine, LedgerPlace, LedgerPurchases } from './ledger'
import { workShares } from './shares'
import type { Meta } from './sql'
import type { Workspace } from './types'

const D = (x: Decimal.Value) => new Decimal(x)

export async function ledgerFlows(conn: PoolConnection, orgId: number, ws: Workspace, meta: Meta): Promise<LedgerFlows> {
  const year = ws.period?.year ?? null
  const placed = await placedLines(conn, orgId)

  // The files a profit and loss splits lines in: each of their lines in the year, split by where a person placed it.
  const read = await readSpendFiles(conn, orgId, ws.files, (id) => meta.files.get(id)?.draftId, ['payroll_summary', 'asset_list'])
  const others: LedgerOtherFile[] = year == null ? [] : read.map((f) => ({
    name: f.name, kind: f.kind, simulated: f.simulated,
    lines: f.lines.flatMap((l) => {
      if (!inYear(l.periodStart, l.periodEnd, year)) return []
      const amount = D(l.amount || 0)
      if (amount.isZero()) return []
      const rows = placed.filter((p) => p.documentId === f.documentId && p.ref === l.ref && inYear(p.periodStart, p.periodEnd, year))
      const out: LedgerOtherLine[] = rows.map((r) => ({ ref: l.ref, name: l.name, amount: D(r.amount).toFixed(2), placed: r.placed, placeId: r.placeId ?? null, place: r.place ?? null }))
      const left = amount.minus(rows.reduce((a, r) => a.plus(r.amount), D(0)))
      if (!left.isZero()) out.push({ ref: l.ref, name: l.name, amount: left.toFixed(2), placed: null, placeId: null, place: null })
      return out
    }),
  }))

  // The year's work, as the map works it: the hours each place's steps (and setups) use, what the steps carry.
  const carry = year == null ? undefined : carryOf(ws.products, (x) => meta.products.get(x.id)?.itemId, new Date().toISOString().slice(0, 10), (x, id) => meta.products.get(x.id)?.items.get(id)?.itemId)
  const worked = year == null ? null : await workShares(conn, orgId, year, carry)
  const usedAt = new Map<string, Decimal>()
  const hoursBy = new Map<string, Map<string, Decimal>>()
  let typedRates = D(0)
  for (const w of worked ?? []) {
    for (const r of w.rates ?? []) {
      if (r.unit === 'h' && !usedAt.has(r.placeId)) usedAt.set(r.placeId, r.quantity)
      if (r.unit === 'h' && r.label === POOL_RATE) {
        const m = hoursBy.get(r.placeId) ?? hoursBy.set(r.placeId, new Map()).get(r.placeId)!
        for (const b of r.by) m.set(b.product, (m.get(b.product) ?? D(0)).plus(b.units.times(b.perOne)))
      } else if (r.cost != null) typedRates = typedRates.plus(r.cost)
    }
  }
  // What the steps carry of each run's bills (only the carriers those bills meter, as the run counts it), by product.
  const carried = (worked ?? []).map((w) => {
    const metered = new Set(w.services.map((m) => m.service))
    const by = new Map<string, Decimal>()
    for (const x of w.carried.filter((c) => c.service != null && metered.has(c.service))) {
      if (x.cost == null || x.quantity.isZero()) continue
      for (const b of x.by) by.set(b.product, (by.get(b.product) ?? D(0)).plus(x.cost.times(b.units.times(b.perOne)).div(x.quantity)))
    }
    return { place: w.place, byProduct: [...by].map(([product, cost]) => ({ product, cost: cost.toFixed() })) }
  })

  // Each place with a pool or a capacity: the map's own capacity figure (pool, practical hours, rate, used, unused).
  const rows = await placeRows(conn, orgId)
  const known = ws.places ?? placesOf(ws.products)
  const pools = await poolsByPlace(conn, orgId)
  const caps = await capacities(conn, orgId)
  const places: LedgerPlace[] = []
  for (const id of new Set([...pools.keys(), ...caps.keys()])) {
    const r = rows.find((x) => String(x.id) === id)
    if (!r) continue
    const drivers = known[id]?.drivers ?? []
    const fromPool = drivers.find((d) => d.basis === 'hour' && d.label === POOL_RATE)
    const typed = !fromPool && drivers.some((d) => d.basis === 'hour' && d.amount != null)
    const fig = capacityFigure(pools.get(id) ?? { amount: D(0), lines: 0, files: [], simulated: false }, caps.get(id), usedAt.get(id) ?? null, fromPool?.amount ?? null, typed)
    places.push({
      placeId: id, place: r.kind === 'site' ? ws.facility?.name ?? r.name : r.name, pool: fig.pool, hours: fig.hours,
      rate: fromPool && fig.rate ? 'pool' : typed ? 'typed' : 'none', rateValue: fig.rate,
      usedHours: fig.usedHours, usedCost: fig.usedCost, unusedHours: fig.unusedHours, unusedCost: fig.unusedCost,
      byProduct: [...(hoursBy.get(id) ?? new Map<string, Decimal>())].map(([product, hours]) => ({ product, hours: hours.toFixed() })),
    })
  }
  return { year, others, places, carried, typedRates: typedRates.toFixed(2), purchases: year == null ? [] : await purchasesOf(conn, orgId, ws, meta, year) }
}

/**
 * The year's purchases files, stated (doc 14 item 1): each item bought in the year, its dollars and quantity, and where
 * it stands now (lib/items/purchase-prices.ts purchaseStatus): priced from these lines, matched to an item that keeps
 * another price, matched to no item or to several, or bought by the dollar.
 */
async function purchasesOf(conn: PoolConnection, orgId: number, ws: Workspace, meta: Meta, year: number): Promise<LedgerPurchases[]> {
  const out: LedgerPurchases[] = []
  for (const f of ws.files.filter((x) => x.result.kind.value === 'purchases' && fileState(x) === 'stated')) {
    const draftId = meta.files.get(f.id)?.draftId
    if (draftId == null) continue
    const [r] = (await conn.query(`SELECT COALESCE(reading #> '{result,read,lines}', '[]'::jsonb) AS lines, COALESCE(reading #> '{result,read,values}', '{}'::jsonb) AS vals FROM document_drafts WHERE org_id = ? AND draft_id = ?`, [orgId, draftId]))[0] as any[]
    if (!r) continue
    const parse = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v)
    const lines = (parse(r.lines) ?? []) as PurchaseLine[]
    const status = await purchaseStatus(conn, orgId, { documentId: Number(f.id.replace(/^d/, '')), name: f.name, lines, values: parse(r.vals) ?? {} })
    const standing = new Map<string, LedgerPurchases['items'][number]['standing']>()
    for (const x of status.priced) standing.set(x.item.name, { kind: 'priced', item: x.itemName })
    for (const x of status.kept) standing.set(x.item.name, { kind: 'kept', item: x.itemName, kept: x.kept })
    for (const x of status.unmatched) standing.set(x.item.name, { kind: x.several ? 'several' : 'unmatched' })
    out.push({
      file: f.name, simulated: f.result.read.values?.simulated === 'yes',
      items: purchasedItems(lines, year).map((it) => ({ ...it, standing: it.price == null ? { kind: 'dollars' } : standing.get(it.name) ?? { kind: 'unmatched' } })),
    })
  }
  return out
}
