/**
 * R6.14 item 3 (doc 14): the plant's waste reaches the steps that make it, as machine energy does, with the manifests as
 * the check.
 *
 * A waste stream is one waste on the year's e-Manifests (its DOT number, else its first federal waste code: the key
 * Records asks its density by). Its kg is what the manifests ship (a volume through the density a person gave on Records);
 * its cost is the hauler's invoices in the year, split over the hauler's streams by kg. A person places it at the place
 * whose steps make it, proposed from the records (the waste's codes and words, and the places' and steps' names, by the
 * EPA Sector Notebook's Exhibit 15) and never placed silently. Placed, it is a driver on that place: kg per hour of its
 * steps' time (or per piece through it), so each product's steps carry their part, priced at the hauler's dollars per kg
 * and factored at EPA's supply chain factor for hazardous waste treatment (the GHG Emission Factors Hub's waste table and
 * WARM hold no solvent or hazardous row). A stream nobody places is "waste no step carries".
 *
 * The check: what all products' steps carry plus what no step carries is the manifests' kg, to the kg, and the hauler's
 * dollars, to the cent. A placement worked out on one year's hours drifts when the routing or the units made change:
 * the check then shows the gap and says to place it again; it is never hidden.
 */
import Decimal from 'decimal.js'
import type { PoolConnection } from '@/lib/db'
import { isWasteItem, WASTE_ITEM_PREFIX } from '@/lib/model/engine'
import type { FactorValue, Item, Model, PlaceDriver } from '@/lib/model/types'
import type { Product } from '@/lib/workspace/types'
import { manifestLines, type ManifestLine } from '@/lib/ledger/manifests'
import { apportion, countsAs } from '@/lib/workspace/shares'
import { carryOf } from './carry'
import { carriedOf, figuresOf, type StepLoad } from './loads'
import { endDriver, PlaceError, setDriver } from './edit'
import { wasteCostSaid, wasteOverhead, type WasteOverhead } from './waste-overhead'
import { cloneWorkspace } from '@/lib/workspace/files'

type Conn = PoolConnection
const D = (x: Decimal.Value) => new Decimal(x)
const q = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => { const [r] = await conn.query(sql, params); return r as any[] }
const sum = (xs: Decimal[]) => xs.reduce((a, x) => a.plus(x), D(0))
const kgs = (x: Decimal.Value) => Number(D(x).toFixed(2)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const usd = (x: Decimal.Value) => `$${Number(D(x).toFixed(2)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** Where a waste's place comes from: which processes make which wastes, as EPA sets it out for fabricated metal shops. */
export const EXHIBIT_15 = 'EPA Sector Notebook, Profile of the Fabricated Metal Products Industry (EPA/310-R-95-007, 1995), Exhibit 15'
/** Why the waste factor is EPA's supply chain factor: the two waste tables EPA publishes hold no row for it. */
export const NO_WASTE_ROW = 'the GHG Emission Factors Hub 2025 Table 9 (Scope 3 Category 5) lists municipal materials only, and WARM v16 (December 2023) has no solvent or hazardous material'
export const SUPPLY_CHAIN_SET = 'EPA Supply Chain GHG Emission Factors v1.3'
export const SUPPLY_CHAIN_URL = 'https://pasteur.epa.gov/uploads/10.23719/1531143/'
/** NAICS 562211, Hazardous Waste Treatment and Disposal: the industry the hauler's dollars buy (account 5500's default). */
export const HAZARDOUS_WASTE_NAICS = '562211'
const CPI = 'CUUR0000SA0'
/** The e-Manifest layout Records keeps a person's answers by (lib/intake). */
const LAYOUT = 'epa-emanifest-json'

/** EPA Form 8700-22 Table II units: by mass to kg, by volume to litres, exactly. */
const KG_PER: Record<string, Decimal> = { K: D(1), M: D(1000), P: D('0.45359237'), T: D('907.18474') }
const L_PER: Record<string, Decimal> = { G: D('3.785411784'), L: D(1), Y: D('764.554857984'), N: D(1000) }
const UNIT_WORDS: Record<string, string> = { G: 'gal', K: 'kg', L: 'L', M: 't', N: 'm3', P: 'lb', T: 'short tons', Y: 'cubic yards' }

/** What the processes of Exhibit 15 make, and the words a place or a step is known by. */
const PROCESSES = {
  degreasing: { re: /\b(degreas|clean|wash|rins)/i, said: 'solvent degreasing and cleaning make ignitable and solvent wastes and still bottoms' },
  cutting: { re: /\b(machin|cnc|mill|turn|lathe|drill|cut|saw|grind|form|bend|stamp|press|punch|shap|boring)/i, said: 'metal cutting and forming use degreasing and cleaning solvents and make solvent still-bottom wastes' },
  finishing: { re: /\b(plat|anodi[sz]|conversion|polish|etch|galvani|finish)/i, said: 'plating and other finishing make spent solutions and sludges' },
  painting: { re: /\b(paint|coat|spray|powder)/i, said: 'painting makes still bottoms, sludges and paint solvents' },
} as const
type Process = keyof typeof PROCESSES
/** By the waste it is, the processes that make it, most specific first. */
const MADE_BY: Record<'solvent' | 'plating' | 'paint', Process[]> = {
  solvent: ['degreasing', 'cutting', 'painting'],
  plating: ['finishing', 'degreasing'],
  paint: ['painting'],
}
function wasteKind(s: { description: string; handling: string | null; method: { description: string | null } | null; codes: string[] }): keyof typeof MADE_BY | null {
  const text = `${s.description} ${s.handling ?? ''} ${s.method?.description ?? ''}`.toLowerCase()
  const codes = s.codes.map((c) => c.toUpperCase())
  if (/\b(paint|lacquer|enamel)/.test(text)) return 'paint'
  if (codes.some((c) => /^F(00[6-9]|019)$/.test(c)) || /\b(plating|anodi[sz]|electroplat|spent (acid|caustic|bath))/.test(text)) return 'plating'
  if (codes.some((c) => /^F00[1-5]$/.test(c)) || /\b(solvent|degreas|distillate|thinner|mineral spirit|naphtha)/.test(text)) return 'solvent'
  return null
}

export const wasteItemId = (key: string) => `${WASTE_ITEM_PREFIX}${key.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'waste'}`

export interface WasteStream {
  key: string
  /** Its Library item (what a place's driver carries). */
  itemId: string
  name: string
  /** The driver's name on the map and the step panel. */
  label: string
  description: string
  codes: string[]
  handling: string | null
  method: { code: string; description: string | null } | null
  simulated: boolean
  manifests: Array<{ tracking: string; shippedOn: string; quantity: string; unit: string; containers: number | null; containerType: string | null }>
  transporters: string[]
  /** What the manifests ship, in their units ("1,870 gal"). */
  shipped: string
  density: { kgPerL: string; said: string } | null
  kg: string | null
  kgWhy: string | null
  /** Its part of the hauler's dollars (by kg), and per kg. */
  cost: string | null
  perKg: string | null
  costWhy: string | null
  /** The places carrying it now (its drivers). */
  placed: Array<{ driverId: string; placeId: string; place: string; basis: string; perBasis: string; source: string }>
  /** What the products' steps carry of it in the year, with each product's part. */
  carried: { kg: string; cost: string | null; kgCo2e: string | null; by: Array<{ product: string; units: string; perOne: string; kg: string }> } | null
  /** Manifests' kg less what the steps carry, when placed (a drift, when the routing or units made changed). */
  gapKg: string | null
  proposal: { placeId: string; place: string; basis: 'hour' | 'piece'; why: string; basisWhy: string; work: string; perBasis: string | null } | null
  /** Places that fit as well, for a person to choose between (no proposal then). */
  choices: Array<{ placeId: string; place: string }>
  said: string
}

export interface WasteHauler { name: string; bills: Array<{ billId: number; number: string; date: string; total: string }>; total: string; streams: string[] }

export interface WasteCheck {
  manifestsKg: string
  carriedKg: string
  notCarriedKg: string
  tiesKg: boolean
  haulerCost: string
  /** The steps' dollars: none, since a step carries a waste's carbon only (Shreya, 2026-12-10). */
  carriedCost: string
  /** The hauler's dollars split over the streams by kg, to the cent (what a stream's carbon per kg rests on). */
  splitCost: string
  /** Where the hauler's dollars sit: the P&L line for waste removal, when the books hold one. */
  heldBy: string
  overhead: WasteOverhead[]
  /** Null where a P&L line carries the dollars into the products (they are the P&L's); else the split ties to the cent. */
  tiesCost: boolean | null
  carriedKgCo2e: string
  /** Streams whose kg is not known (a volume with no density): outside both sides, named. */
  unknownKg: string[]
  notCarried: Array<{ key: string; kg: string | null; cost: string | null; why: string }>
  byProduct: Array<{ product: string; units: string; kg: string; cost: string | null; kgCo2e: string | null }>
  said: string
}

export interface WasteState { year: number; streams: WasteStream[]; haulers: WasteHauler[]; check: WasteCheck }

/** How the workspace's products are keyed in the books (their item rows), as carryOf takes them. */
export interface ProductRows { rowOf: (p: Product) => number | undefined; partRowOf?: (p: Product, itemId: string) => number | undefined }

/** Units made in the year per item row, in pieces the per-one figures multiply (as the shares run counts them). */
async function unitsMade(conn: Conn, orgId: number, year: number, unitOf: (row: number) => string | null | undefined): Promise<Map<number, Decimal>> {
  const out = new Map<number, Decimal>()
  const jobs = await q(conn, `SELECT item_id, quantity::text AS quantity, unit FROM jobs WHERE org_id = ? AND made_name IS NOT NULL AND quantity IS NOT NULL AND item_id IS NOT NULL AND opened_on BETWEEN ?::date AND ?::date ORDER BY job_id`, [orgId, `${year}-01-01`, `${year}-12-31`])
  for (const j of jobs) {
    const row = Number(j.item_id)
    const unit = unitOf(row)
    if (unit === undefined || !countsAs(j.unit == null ? null : String(j.unit), unit)) continue
    out.set(row, (out.get(row) ?? D(0)).plus(j.quantity))
  }
  return out
}

/**
 * The work each place's steps do in the year, per kg per basis: a probe driver of 1 kg per hour (and per piece) on each
 * place, carried as any driver is (lib/plant/loads.ts), over the units made. So a placement's kg per hour, times what
 * the steps work, is exactly what they will carry.
 */
async function workAt(conn: Conn, orgId: number, year: number, products: Product[], rows: ProductRows, placeIds: string[], asOf: string): Promise<Map<string, { hours: Decimal; pieces: Decimal }>> {
  const out = new Map<string, { hours: Decimal; pieces: Decimal }>(placeIds.map((id) => [id, { hours: D(0), pieces: D(0) }]))
  if (!placeIds.length) return out
  const item: Item = { id: `${WASTE_ITEM_PREFIX}probe`, name: 'probe', category: 'consumable', prices: [], factors: [] }
  const probe = (id: string, basis: 'hour' | 'piece'): PlaceDriver => ({ id: `probe-${basis}-${id}`, basis, label: `probe ${basis}`, item, quantity: '1', unit: 'kg', source: { label: 'probe', kind: 'typed' } })
  const probed = products.map((p) => {
    if (!p.versions.length) return p
    const last = p.versions[p.versions.length - 1]
    const places = { ...(last.model.places ?? {}) }
    for (const id of placeIds) if (places[id]) places[id] = { ...places[id], drivers: [...places[id].drivers, probe(id, 'hour'), probe(id, 'piece')] }
    return { ...p, versions: [...p.versions.slice(0, -1), { ...last, model: { ...last.model, places } as Model }] }
  })
  const carry = carryOf(probed, rows.rowOf, asOf, rows.partRowOf)
  if (!carry) return out
  const units = await unitsMade(conn, orgId, year, (row) => carry.loads.get(row)?.unit)
  for (const [row, p] of carry.loads) {
    const n = units.get(row)
    if (!n) continue
    for (const l of p.loads) {
      const m = /^probe-(hour|piece)-(.+)$/.exec(l.driverId)
      const at = m && out.get(m[2])
      if (!at) continue
      if (m![1] === 'hour') at.hours = at.hours.plus(n.times(l.perOne))
      else at.pieces = at.pieces.plus(n.times(l.perOne))
    }
  }
  return out
}

/** The year's waste: its streams, the hauler's dollars, what the steps carry, the proposals, and the check. */
export async function wasteState(conn: Conn, orgId: number, year: number, products: Product[], rows: ProductRows, opts: { asOf?: string; propose?: boolean } = {}): Promise<WasteState | null> {
  const asOf = opts.asOf ?? new Date().toISOString().slice(0, 10)
  const from = `${year}-01-01`, to = `${year}-12-31`
  const lines = await manifestLines(conn as any, orgId, from, to)
  if (!lines.length) return null
  const byKey = new Map<string, ManifestLine[]>()
  for (const l of lines) (byKey.get(l.waste) ?? byKey.set(l.waste, []).get(l.waste)!).push(l)

  // The densities a person gave on Records, by the waste they belong to.
  const answers = await q(conn, `SELECT code, answer FROM intake_layout_answers WHERE org_id = ? AND layout = ? AND code = ANY(?::text[])`, [orgId, LAYOUT, [...byKey.keys()].map((k) => `density:${k}`)])
  const densityOf = new Map<string, { kgPerL: Decimal; said: string }>()
  for (const a of answers) {
    const said = String(a.answer ?? '').trim()
    const d = Number(said.replace(/\s*kg\s*(\/|per)\s*l(itre|iter)?$/i, ''))
    if (said && Number.isFinite(d) && d > 0 && d <= 23) densityOf.set(String(a.code).slice('density:'.length), { kgPerL: D(said.replace(/\s*kg\s*(\/|per)\s*l(itre|iter)?$/i, '')), said })
  }

  // The hauler's bills: in the year from a vendor the manifests name as transporter, or named by a manifest.
  const transporters = [...new Set(lines.map((l) => l.transporter).filter((t): t is string => !!t?.trim()))]
  const named = [...new Set(lines.map((l) => l.billId).filter((b): b is number => b != null))]
  const bills = await q(conn,
    `SELECT b.bill_id, b.bill_number, b.bill_date::text AS bill_date, b.total::text AS total, b.kind, v.vendor_name
       FROM bills b JOIN vendors v ON v.vendor_id = b.vendor_id AND v.org_id = b.org_id
      WHERE b.org_id = ? AND NOT b.is_void
        AND ((b.bill_date BETWEEN ?::date AND ?::date AND lower(v.vendor_name) = ANY(?::text[])) OR b.bill_id = ANY(?::integer[]))
      ORDER BY b.bill_date, b.bill_id`,
    [orgId, from, to, transporters.map((t) => t.trim().toLowerCase()), named])
  const haulerOf = (l: ManifestLine) => {
    const b = l.billId == null ? null : bills.find((x) => Number(x.bill_id) === l.billId)
    return String(b?.vendor_name ?? l.transporter ?? '').trim()
  }
  const haulers = new Map<string, WasteHauler>()
  for (const b of bills) {
    const name = String(b.vendor_name).trim()
    const h = haulers.get(name.toLowerCase()) ?? haulers.set(name.toLowerCase(), { name, bills: [], total: '0.00', streams: [] }).get(name.toLowerCase())!
    const total = D(b.total).times(b.kind === 'credit_memo' ? -1 : 1)
    h.bills.push({ billId: Number(b.bill_id), number: String(b.bill_number), date: String(b.bill_date), total: total.toFixed(2) })
    h.total = D(h.total).plus(total).toFixed(2)
  }

  // Each stream's kg.
  const streams: WasteStream[] = []
  for (const [key, ls] of byKey) {
    const first = ls[0]
    const density = densityOf.get(key) ?? null
    let kg: Decimal | null = D(0)
    let kgWhy: string | null = null
    const shipped = new Map<string, Decimal>()
    for (const l of ls) {
      shipped.set(l.unit, (shipped.get(l.unit) ?? D(0)).plus(l.quantity))
      if (KG_PER[l.unit]) kg = kg?.plus(D(l.quantity).times(KG_PER[l.unit])) ?? null
      else if (L_PER[l.unit] && density) kg = kg?.plus(D(l.quantity).times(L_PER[l.unit]).times(density.kgPerL)) ?? null
      else {
        kg = null
        kgWhy = L_PER[l.unit] ? `${key} is shipped by volume and its density is not given on Records yet` : `manifest ${l.tracking} line ${l.lineNo} is in "${l.unit}", not a unit of the manifest's Table II`
      }
    }
    const handling = ls.map((l) => l.handling).find(Boolean) ?? null
    const itemId = wasteItemId(key)
    const label = `Waste ${key}${handling ? `, ${handling.replace(/[.\s]+$/, '')}` : ''}`.slice(0, 120)
    const h = [...new Set(ls.map(haulerOf).filter(Boolean))]
    for (const name of h) haulers.get(name.toLowerCase())?.streams.push(key)
    streams.push({
      key, itemId, name: `Waste ${key}: ${first.description}`.slice(0, 200), label, description: first.description, codes: first.codes, handling, method: first.method,
      simulated: ls.some((l) => l.simulated),
      manifests: ls.map((l) => ({ tracking: l.tracking, shippedOn: l.shippedOn, quantity: String(l.quantity), unit: l.unit, containers: l.containers, containerType: l.containerType })),
      transporters: h, shipped: [...shipped].map(([u, n]) => `${Number(n).toLocaleString('en-US')} ${UNIT_WORDS[u] ?? u}`).join(' and '),
      density: density ? { kgPerL: density.kgPerL.toFixed(), said: density.said } : null,
      kg: kg == null ? null : kg.toFixed(), kgWhy, cost: null, perKg: null, costWhy: null, placed: [], carried: null, gapKg: null, proposal: null, choices: [], said: '',
    })
  }

  // The hauler's dollars over its streams, by kg, to the cent (a stream whose kg is not known holds the split back).
  for (const h of haulers.values()) {
    const mine = streams.filter((s) => s.transporters.some((t) => t.toLowerCase() === h.name.toLowerCase()))
    if (!mine.length) continue
    const open = mine.filter((s) => s.kg == null)
    if (open.length) { for (const s of mine) s.costWhy = `${h.name}'s ${usd(h.total)} is split over its wastes by kg, and ${open.map((x) => x.key).join(', ')} has no kg yet`; continue }
    const parts = apportion(D(h.total), mine.map((s) => D(s.kg!)), 2)
    mine.forEach((s, i) => {
      s.cost = D(s.cost ?? 0).plus(parts[i]).toFixed(2)
    })
  }
  for (const s of streams) {
    if (s.cost == null && !s.costWhy) s.costWhy = s.transporters.length ? `no invoice from ${s.transporters.join(' or ')} in ${year} is in the books` : 'its manifests name no transporter, and none names a bill'
    if (s.cost != null && s.kg != null && D(s.kg).gt(0)) s.perKg = D(s.cost).div(s.kg).toDecimalPlaces(8).toFixed()
  }

  // Where each is placed now (its drivers in force).
  const placedRows = await q(conn,
    `SELECT d.driver_id, d.cost_center_id, c.center_name, d.basis, d.quantity::text AS quantity, d.source, s.item_key
       FROM place_drivers d JOIN stock_items s ON s.item_id = d.item_id AND s.org_id = d.org_id
       JOIN cost_centers c ON c.cost_center_id = d.cost_center_id AND c.org_id = d.org_id
      WHERE d.org_id = ? AND d.ended_at IS NULL AND s.item_key = ANY(?::text[]) ORDER BY d.driver_id`,
    [orgId, streams.map((s) => s.itemId)])
  for (const r of placedRows) {
    const s = streams.find((x) => x.itemId === String(r.item_key))
    s?.placed.push({ driverId: String(r.driver_id), placeId: String(r.cost_center_id), place: String(r.center_name), basis: String(r.basis), perBasis: D(r.quantity ?? 0).toFixed(), source: String(r.source) })
  }

  // What the products' steps carry of each, over the year's units made, figured once on the total (as the map does).
  const byProduct = new Map<string, { units: Decimal; kg: Decimal; cost: Decimal | null; kgCo2e: Decimal | null }>()
  if (placedRows.length) {
    const carry = carryOf(products, rows.rowOf, asOf, rows.partRowOf)
    if (carry) {
      const units = await unitsMade(conn, orgId, year, (row) => carry.loads.get(row)?.unit)
      const list: Array<{ name: string; loads: StepLoad[]; units: Decimal | null }> = []
      for (const [row, p] of carry.loads) {
        const loads = p.loads.filter((l) => isWasteItem(l.item))
        if (loads.length) list.push({ name: p.name, loads, units: units.get(row) ?? null })
      }
      const carried = carriedOf(list, carry.grid, asOf)
      for (const s of streams) {
        const mine = carried.filter((c) => c.item.id === s.itemId)
        if (!mine.length) continue
        const by = mine.flatMap((c) => c.by.map((b) => ({ product: b.product, units: b.units.toFixed(), perOne: b.perOne.toFixed(), kg: b.units.times(b.perOne).toFixed() })))
        s.carried = {
          kg: sum(mine.map((c) => c.quantity)).toFixed(),
          cost: mine.every((c) => c.cost != null) ? sum(mine.map((c) => c.cost!)).toFixed() : null,
          kgCo2e: mine.every((c) => c.kg != null) ? sum(mine.map((c) => c.kg!)).toFixed() : null,
          by,
        }
        // Each product's part, figured on its own kg (the check adds the totals, figured once).
        for (const b of by) {
          const item = mine[0].item
          const f = figuresOf(item, D(b.kg), 'kg', carry.grid, asOf)
          const at = byProduct.get(b.product) ?? byProduct.set(b.product, { units: D(b.units), kg: D(0), cost: D(0), kgCo2e: D(0) }).get(b.product)!
          at.kg = at.kg.plus(b.kg)
          at.cost = at.cost == null || f.cost == null ? null : at.cost.plus(f.cost)
          at.kgCo2e = at.kgCo2e == null || f.kg == null ? null : at.kgCo2e.plus(f.kg)
        }
      }
    }
  }
  for (const s of streams) if (s.placed.length && s.kg != null) s.gapKg = D(s.kg).minus(s.carried?.kg ?? 0).toFixed()

  // Proposals for the streams no place carries: the place whose steps make it, by Exhibit 15, with work in the year.
  const waiting = streams.filter((s) => !s.placed.length)
  if (waiting.length && opts.propose !== false) {
    const places = await q(conn,
      `SELECT c.cost_center_id, c.center_name, coalesce(string_agg(DISTINCT o.operation_name, '|'), '') AS steps
         FROM cost_centers c
         LEFT JOIN operations o ON o.org_id = c.org_id AND o.work_centre_id = c.cost_center_id
               AND EXISTS (SELECT 1 FROM recipes r WHERE r.org_id = o.org_id AND r.recipe_id = o.recipe_id AND r.valid_to IS NULL)
        WHERE c.org_id = ? AND c.is_active AND c.place_kind <> 'site'
        GROUP BY c.cost_center_id, c.center_name ORDER BY c.cost_center_id`, [orgId])
    const work = await workAt(conn, orgId, year, products, rows, places.map((p) => String(p.cost_center_id)), asOf)
    for (const s of waiting) {
      const kind = wasteKind(s)
      if (!kind) { s.said = `${s.key} is no waste Exhibit 15 ties to a process (solvents, plating, paint): a person says which place makes it`; continue }
      for (const proc of MADE_BY[kind]) {
        const fits = places.flatMap((p) => {
          const id = String(p.cost_center_id), w = work.get(id)
          if (!w || (w.hours.lte(0) && w.pieces.lte(0))) return []
          const steps = String(p.steps).split('|').filter(Boolean)
          const byName = PROCESSES[proc].re.test(String(p.center_name))
          const step = byName ? null : steps.find((x) => PROCESSES[proc].re.test(x))
          return byName || step ? [{ id, name: String(p.center_name), how: byName ? 'its name' : `its step ${step}`, w }] : []
        })
        if (!fits.length) continue
        if (fits.length > 1) {
          s.choices = fits.map((f) => ({ placeId: f.id, place: f.name }))
          s.said = `${fits.map((f) => f.name).join(' and ')} each fit (${PROCESSES[proc].said}, ${EXHIBIT_15}): which one makes ${s.key}?`
          break
        }
        const f = fits[0]
        const basis = f.w.hours.gt(0) ? 'hour' as const : 'piece' as const
        const workSaid = basis === 'hour' ? `${Number(f.w.hours.toFixed(2)).toLocaleString('en-US')} h of its steps' time in ${year}` : `${Number(f.w.pieces.toFixed(0)).toLocaleString('en-US')} pieces through its steps in ${year}`
        s.proposal = {
          placeId: f.id, place: f.name, basis,
          why: `${f.name}, by ${f.how}: ${PROCESSES[proc].said} (${EXHIBIT_15}); the manifests say ${s.handling ? `"${s.handling.replace(/[.\s]+$/, '')}"` : s.description}`,
          basisWhy: basis === 'hour'
            ? `per hour of ${f.name}'s work: the manifests give the year's drums, not a figure per piece, and the routing gives each step's time there, so a product whose step takes longer carries more`
            : `per piece through ${f.name}: its steps state no time, so each piece through them carries the same`,
          work: workSaid,
          perBasis: s.kg == null ? null : D(s.kg).div(basis === 'hour' ? f.w.hours : f.w.pieces).toDecimalPlaces(9).toFixed(),
        }
        break
      }
      if (!s.proposal && !s.choices.length && !s.said) s.said = `no place on the map with work in ${year} is named for a process that makes ${s.key} (${MADE_BY[kind].map((p) => PROCESSES[p].said).join('; ')}, ${EXHIBIT_15}): a person says which place makes it`
    }
  }

  // The check.
  const known = streams.filter((s) => s.kg != null)
  const manifestsKg = sum(known.map((s) => D(s.kg!)))
  const carriedKg = sum(streams.map((s) => D(s.carried?.kg ?? 0)))
  const notCarried = streams.filter((s) => !s.placed.length).map((s) => ({
    key: s.key, kg: s.kg, cost: s.cost,
    why: s.proposal ? `not placed yet: proposed at ${s.proposal.place}, ${s.proposal.basisWhy}` : s.said || 'not placed yet',
  }))
  const notCarriedKg = sum(notCarried.filter((n) => n.kg != null).map((n) => D(n.kg!)))
  const haulerCost = sum([...haulers.values()].map((h) => D(h.total)))
  const carriedCost = sum(streams.map((s) => D(s.carried?.cost ?? 0)))
  // The hauler's dollars over the streams by kg; a hauler's not split (a stream with no kg yet) counts whole, apart.
  const unsplit = sum([...haulers.values()].filter((h) => !streams.some((s) => s.cost != null && h.streams.includes(s.key))).map((h) => D(h.total)))
  const splitCost = sum(streams.filter((s) => s.cost != null).map((s) => D(s.cost!)))
  const carriedKgCo2e = sum(streams.map((s) => D(s.carried?.kgCo2e ?? 0)))
  const r2 = (x: Decimal) => x.toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
  const tiesKg = carriedKg.plus(notCarriedKg).minus(manifestsKg).abs().lt(0.5) && carriedKg.plus(notCarriedKg).round().eq(manifestsKg.round())
  // Shreya, 2026-12-10: steps carry waste carbon only. Where a P&L line carries the hauler's dollars into the products, they
  // are the P&L's; where none does, the split over the streams ties to the invoices, to the cent.
  const overhead = await wasteOverhead(conn, orgId, year)
  const heldBy = wasteCostSaid(overhead)
  const tiesCost = overhead.some((o) => o.carried) ? null : r2(splitCost).plus(r2(unsplit)).eq(r2(haulerCost)) && carriedCost.isZero()
  const drift = streams.filter((s) => s.gapKg != null && D(s.gapKg).abs().gte(0.5))
  const products2 = [...byProduct].map(([product, x]) => ({ product, units: x.units.toFixed(), kg: x.kg.toFixed(), cost: x.cost?.toFixed() ?? null, kgCo2e: x.kgCo2e?.toFixed() ?? null }))
  const said = [
    `Waste in ${year}: ${plural(new Set(lines.map((l) => l.manifestId)).size, 'manifest')} ship ${kgs(manifestsKg)} kg${known.length < streams.length ? ` (and ${streams.filter((s) => s.kg == null).map((s) => s.key).join(', ')}, whose kg is not known)` : ''}.`,
    `The products' steps carry ${kgs(carriedKg)} kg${products2.length ? ` (${products2.map((p) => `${p.product} ${kgs(p.kg)} kg`).join('; ')})` : ''} and no step carries ${kgs(notCarriedKg)} kg: ${tiesKg ? 'together the manifests\' total, to the kg' : `${kgs(carriedKg.plus(notCarriedKg).minus(manifestsKg).abs())} kg ${carriedKg.plus(notCarriedKg).gt(manifestsKg) ? 'more' : 'less'} than the manifests`}.`,
    haulers.size
      ? `The hauler's invoices come to ${usd(haulerCost)}${tiesCost == null ? '' : `, split over the wastes by kg ${tiesCost ? 'to the cent' : `${usd(r2(splitCost).plus(r2(unsplit)).minus(r2(haulerCost)).abs())} off`}`}: steps carry the waste's carbon at $0, and ${heldBy.replace(/^a step carries a waste's carbon only, and /, '')}.`
      : `No hauler's invoice for these manifests is in the books for ${year}, so the waste's carbon per kg is not known (it rests on the hauler's dollars per kg).`,
    ...drift.map((s) => `${s.key}: the steps carry ${kgs(s.carried?.kg ?? 0)} kg against the manifests' ${kgs(s.kg!)} kg, because the steps' hours or the units made changed since it was placed: place it again.`),
  ].join(' ')
  for (const s of streams) {
    if (s.said) continue
    if (s.placed.length) s.said = `${s.key}: ${s.kg == null ? 'kg not known' : `${kgs(s.kg)} kg`} carried by ${s.placed.map((p) => p.place).join(' and ')}'s steps${s.carried ? `, ${kgs(s.carried.kg)} kg over the year's units made` : ''}`
    else if (s.proposal) s.said = `${s.key}: no step carries it yet; proposed at ${s.proposal.place} (${s.proposal.work})`
  }
  return {
    year, streams, haulers: [...haulers.values()],
    check: {
      manifestsKg: manifestsKg.toFixed(), carriedKg: carriedKg.toFixed(), notCarriedKg: notCarriedKg.toFixed(), tiesKg: tiesKg && !drift.length,
      haulerCost: haulerCost.toFixed(2), carriedCost: carriedCost.toFixed(2), splitCost: r2(splitCost).plus(r2(unsplit)).toFixed(2), heldBy, overhead, tiesCost,
      carriedKgCo2e: carriedKgCo2e.toFixed(), unknownKg: streams.filter((s) => s.kg == null).map((s) => s.key), notCarried, byProduct: products2, said,
    },
  }
}

/** What Home and Site say of the year's waste (lib/workspace/site.ts coverage). */
export interface WasteSummary {
  year: number
  manifests: number
  kg: string
  cost: string
  carriedKg: string
  notCarriedKg: string
  /** Where the hauler's dollars sit (steps carry the waste's carbon only). */
  heldBy: string
  places: string[]
  /** Every kg the manifests ship has a place, the steps carry what they ship, and the hauler's dollars are known and tie. */
  ties: boolean
  /** What waits, in a sentence, and where a person does it: Records (a density, the invoices) or the Plant map. */
  blocks: string | null
  where: 'records' | 'map' | null
  said: string
}
export function wasteSummary(state: WasteState, manifests: number): WasteSummary {
  const c = state.check
  const places = [...new Set(state.streams.flatMap((s) => s.placed.map((p) => p.place)))]
  const drift = state.streams.filter((s) => s.gapKg != null && D(s.gapKg).abs().gte(0.5))
  const unpriced = state.streams.filter((s) => s.cost == null)
  const keys = (xs: Array<{ key: string }>) => xs.map((x) => x.key).join(', ')
  const [blocks, where]: [string | null, 'records' | 'map' | null] = c.unknownKg.length
    ? [`the kg of ${c.unknownKg.join(', ')} is not known: give its density on Records (it is shipped by volume)`, 'records']
    : c.notCarried.length
      ? [`${kgs(c.notCarriedKg)} kg no step carries: confirm where ${keys(c.notCarried)} is made on the Plant map`, 'map']
      : drift.length
        ? [`the steps carry ${kgs(c.carriedKg)} kg against the manifests' ${kgs(c.manifestsKg)} kg: place ${keys(drift)} again on the Plant map, since the steps' hours or the units made changed`, 'map']
        : unpriced.length
          ? [`${unpriced[0].costWhy}: drop the hauler's invoices on Records, since its carbon per kg rests on their dollars per kg`, 'records']
          : !c.tiesKg || c.tiesCost === false ? [c.said, 'map'] : [null, null]
  return {
    year: state.year, manifests, kg: c.manifestsKg, cost: c.haulerCost, carriedKg: c.carriedKg, notCarriedKg: c.notCarriedKg, heldBy: c.heldBy,
    places, ties: blocks == null, blocks, where, said: c.said,
  }
}

/**
 * A person confirms where a waste is made: its Library item (priced at the hauler's dollars per kg, factored at EPA's
 * supply chain factor for hazardous waste treatment) and a driver on that place, kg per hour of its steps' time (or per
 * piece), worked so the year's steps carry the manifests' kg. It ends the stream's drivers elsewhere (one place makes it).
 */
export async function placeWaste(conn: Conn, orgId: number, userId: number, key: string, o: { placeId: unknown; basis?: unknown; note?: string }): Promise<{ driverId: number | null; perBasis: string; said: string }> {
  // The workspace's own load and save; imported here, since the workspace's load reads this module (Home's waste).
  const { loadWorkspace, persistWorkspace } = await import('@/lib/workspace/sql')
  const { ws, meta } = await loadWorkspace(conn, orgId)
  const year = ws.period?.year ?? null
  if (year == null) throw new PlaceError('No reporting year yet: the waste is placed for the year its manifests and production are in')
  const placeId = Number(o.placeId)
  if (!Number.isInteger(placeId) || placeId <= 0) throw new PlaceError('Say which place makes this waste')
  const rows: ProductRows = { rowOf: (p) => meta.products.get(p.id)?.itemId, partRowOf: (p, id) => meta.products.get(p.id)?.items.get(id)?.itemId }
  const state = await wasteState(conn, orgId, year, ws.products, rows)
  const s = state?.streams.find((x) => x.key.toLowerCase() === String(key).trim().toLowerCase())
  if (!s) throw new PlaceError(`No waste ${key} was shipped in ${year} by the manifests on Records`)
  if (s.kg == null) throw new PlaceError(`${s.kgWhy}: give it on Records first`)
  const basis = o.basis == null || o.basis === '' ? (s.proposal?.placeId === String(placeId) ? s.proposal.basis : 'hour') : String(o.basis).trim().toLowerCase()
  if (basis !== 'hour' && basis !== 'piece') throw new PlaceError('A waste is carried per hour of the place\'s work or per piece through it')
  const [place] = await q(conn, `SELECT center_name, place_kind, is_active FROM cost_centers WHERE org_id = ? AND cost_center_id = ?`, [orgId, placeId])
  if (!place) throw new PlaceError('That place is not on the map')
  if (place.place_kind === 'site') throw new PlaceError('The site itself has no steps: place the waste where the steps that make it run')
  const work = (await workAt(conn, orgId, year, ws.products, rows, [String(placeId)], new Date().toISOString().slice(0, 10))).get(String(placeId))!
  const over = basis === 'hour' ? work.hours : work.pieces
  if (over.lte(0)) throw new PlaceError(basis === 'hour'
    ? `No product's steps at ${place.center_name} have a time and units made in ${year}, so no hour there would carry it: put it where the steps that make it run, or per piece`
    : `No product made in ${year} passes through ${place.center_name}'s steps, so nothing there would carry it: put it where the steps that make it run`)
  const perBasis = D(s.kg).div(over).toDecimalPlaces(9)
  if (perBasis.lte(0)) throw new PlaceError(`${s.key} weighs nothing by its manifests: nothing to place`)

  // Its Library item: EPA's factor per kg, on the hauler's dollars per kg. No price: a step carries a waste's carbon only, and
  // the hauler's dollars stay where the books hold them (Shreya, 2026-12-10).
  const before = cloneWorkspace(ws)
  const kind = s.simulated ? 'simulated' as const : 'record' as const
  const manifests = new Set(s.manifests.map((m) => m.tracking)).size
  const factor = await wasteFactor(conn, s.perKg == null ? null : D(s.perKg), year)
  const prior = ws.library[s.itemId]
  if (!prior && Object.values(ws.library).some((i) => i.name.toLowerCase() === s.name.toLowerCase())) throw new PlaceError(`The Library has another item named ${s.name}: rename it first`)
  ws.library[s.itemId] = { ...(prior ?? {}), id: s.itemId, name: prior?.name ?? s.name, category: 'consumable', prices: [], factors: factor ? [factor] : [] }
  await persistWorkspace(conn, orgId, userId, before, ws, meta)

  // One place makes it: its drivers elsewhere (or on another basis) end, kept in the place's history.
  for (const p of s.placed) if (p.placeId !== String(placeId) || p.basis !== basis) await endDriver(conn, orgId, userId, Number(p.driverId), `placed at ${place.center_name} instead`)
  const density = s.density ? ` at ${s.density.kgPerL} kg/L, the density given on Records,` : ''
  const source = `${plural(manifests, 'manifest')} of ${year}: ${s.shipped} of ${s.key}${density} = ${kgs(s.kg)} kg, over ${basis === 'hour' ? `${Number(over.toFixed(2)).toLocaleString('en-US')} h of ${place.center_name}'s steps (units made x routing time)` : `${Number(over.toFixed(0)).toLocaleString('en-US')} pieces through ${place.center_name}'s steps`}`
  const driverId = await setDriver(conn, orgId, userId, placeId, {
    basis, label: s.label, itemId: s.itemId, quantity: perBasis.toFixed(), unit: 'kg', source: source.slice(0, 255), sourceKind: kind, sourceYear: year,
    note: o.note ?? `placed by a person${s.proposal?.placeId === String(placeId) ? `, as proposed: ${s.proposal.why}` : ''}`,
  }, ws.library)
  return { driverId, perBasis: perBasis.toFixed(), said: `${s.key} at ${place.center_name}: ${perBasis.toFixed()} kg per ${basis === 'hour' ? 'hour of its steps' : 'piece through it'}` }
}

/** End a waste's placement: no step carries it, and the check says so. */
export async function unplaceWaste(conn: Conn, orgId: number, userId: number, key: string, note?: string): Promise<number> {
  const rows = await q(conn,
    `SELECT d.driver_id FROM place_drivers d JOIN stock_items s ON s.item_id = d.item_id AND s.org_id = d.org_id
      WHERE d.org_id = ? AND d.ended_at IS NULL AND s.item_key = ?`, [orgId, wasteItemId(String(key).trim())])
  if (!rows.length) throw new PlaceError(`No place carries ${key}`)
  for (const r of rows) await endDriver(conn, orgId, userId, Number(r.driver_id), note ?? 'no longer placed')
  return rows.length
}

/**
 * The waste's factor per kg: EPA's supply chain factor for hazardous waste treatment and disposal (kg CO2e per 2022
 * dollar, with margins), times the hauler's dollars per kg brought to 2022 dollars by the CPI-U. The same method the
 * site's scope 3 counts the hauler's bills by (account 5500's default industry), so product and site agree.
 */
export async function wasteFactor(conn: Conn, perKg: Decimal | null, year: number): Promise<FactorValue | null> {
  if (perKg == null) return null
  const [sf] = await q(conn, `SELECT naics_title, kg_per_usd::text AS kg FROM spend_factors WHERE naics_code = ?`, [HAZARDOUS_WASTE_NAICS])
  const cpi = await q(conn, `SELECT year, value::text AS value FROM price_indexes WHERE series_id = ? AND year IN (2022, ?)`, [CPI, year])
  const base = cpi.find((r) => Number(r.year) === 2022), then = cpi.find((r) => Number(r.year) === year)
  if (!sf || !base || !then) return null
  const value = perKg.times(base.value).div(then.value).times(sf.kg).toDecimalPlaces(12)
  return {
    value: value.toFixed(), perUnit: 'kg', rule: 'industry', region: 'US',
    source: {
      label: `${SUPPLY_CHAIN_SET}, NAICS ${HAZARDOUS_WASTE_NAICS} ${sf.naics_title}: ${D(sf.kg).toFixed()} kg CO2e per 2022 USD (with margins) x CPI-U ${D(base.value).toFixed()}/${D(then.value).toFixed()} x the hauler's $${perKg.toFixed()}/kg (Hub 2025 Table 9 and WARM v16 have no row for it)`.slice(0, 255),
      kind: 'published', year: 2024, url: SUPPLY_CHAIN_URL,
    },
  }
}
