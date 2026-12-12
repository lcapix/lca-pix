/**
 * R2 (doc 14, fault 18): the map is the plant's own model, edited by a person. A place is made, renamed, moved, given
 * another kind, retired and restored; each change is a place_events row (who, when, before and after in words). A
 * place's drivers say what one hour of a step there, one piece through it, or one year standing carries; setting one
 * ends the current row of that basis and label and adds the next (place_drivers keeps the history). Every refusal is a
 * sentence a person can act on; nothing is kept when one is thrown (the caller's transaction rolls back).
 */
import Decimal from 'decimal.js'
import type { PoolConnection } from '@/lib/db'
import { convert } from '@/lib/model/engine'
import type { Item, Source } from '@/lib/model/types'
import { siteOf } from '@/lib/agent/store'

type Conn = PoolConnection
const rows = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => { const [r] = await conn.query(sql, params); return r as any[] }
const insertId = async (conn: Conn, sql: string, key: string, params: unknown[]): Promise<number> => {
  const [r] = await rows(conn, `WITH x AS (${sql} RETURNING ${key}) SELECT ${key} FROM x`, params)
  return Number(r[key])
}

export class PlaceError extends Error {}

/** R5a: the hourly rate worked out from a place's pool over its practical capacity (lib/plant/pools.ts); never typed. */
export const POOL_RATE = 'Capacity rate, from its pool'

export const PLACE_KINDS = ['line', 'stage', 'operation', 'task'] as const
export type PlaceKind = (typeof PLACE_KINDS)[number]
const RANK: Record<string, number> = { site: 0, line: 1, stage: 2, operation: 3, task: 4 }
// The plant's own words for a place (2026-12-11): the stored kinds keep their short names.
const KIND_WORDS: Record<string, string> = { site: 'the site', line: 'a line', stage: 'an area', operation: 'a work centre', task: 'a station' }
const SOURCE_KINDS = ['typed', 'record', 'published', 'proxy', 'simulated'] as const

interface PlaceRow { id: number; facilityId: number; name: string; kind: string; parentId: number | null; active: boolean }

async function placeRow(conn: Conn, orgId: number, id: number): Promise<PlaceRow> {
  const [r] = await rows(conn, `SELECT cost_center_id, facility_id, center_name, place_kind, parent_id, is_active FROM cost_centers WHERE org_id = ? AND cost_center_id = ?`, [orgId, id])
  if (!r) throw new PlaceError('That place is not on the map')
  return { id: Number(r.cost_center_id), facilityId: Number(r.facility_id), name: String(r.center_name), kind: String(r.place_kind), parentId: r.parent_id == null ? null : Number(r.parent_id), active: !!r.is_active }
}
const nameOf = (p: PlaceRow, siteName: string) => (p.kind === 'site' ? siteName : p.name)

async function event(conn: Conn, orgId: number, userId: number, p: { id: number; facilityId: number }, action: string, before: string | null, after: string | null, note?: string | null) {
  await conn.query(
    `INSERT INTO place_events (org_id, facility_id, cost_center_id, action, before_text, after_text, note, done_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, p.facilityId, p.id, action, before?.slice(0, 255) ?? null, after?.slice(0, 255) ?? null, note?.trim().slice(0, 500) || null, userId],
  )
}

function cleanName(name: unknown): string {
  const n = String(name ?? '').replace(/\s+/g, ' ').trim()
  if (!n) throw new PlaceError('A place needs a name')
  if (n.length > 120) throw new PlaceError('A place name is at most 120 characters')
  return n
}
function cleanKind(kind: unknown): PlaceKind {
  const k = String(kind ?? '').trim().toLowerCase()
  if (!(PLACE_KINDS as readonly string[]).includes(k)) throw new PlaceError('A place is a line, an area, a work centre or a station')
  return k as PlaceKind
}

/** No two places in use at a site share a name: a routing step names its place, and a name must say which. */
async function nameFree(conn: Conn, orgId: number, facilityId: number, name: string, except: number | null) {
  const [dup] = await rows(conn, `SELECT center_name, center_kind FROM cost_centers WHERE org_id = ? AND facility_id = ? AND is_active AND place_kind <> 'site' AND lower(center_name) = lower(?) AND (?::integer IS NULL OR cost_center_id <> ?)`, [orgId, facilityId, name, except, except])
  // The books' own centre is off the map while empty (lib/plant/map.ts), so its name is refused in its own words.
  if (dup?.center_kind === 'administration') throw new PlaceError(`${dup.center_name} is the books' own cost centre (where a line that names none is kept): give this place its own name`)
  if (dup) throw new PlaceError(`${dup.center_name} is already on the map: give this place its own name`)
}

/** A place sits under the site or a place of a higher kind (a line holds stages, operations and tasks; never the reverse). */
function fits(parent: PlaceRow, kind: string, siteName: string) {
  if (!parent.active) throw new PlaceError(`${nameOf(parent, siteName)} is retired: restore it first, or put this place somewhere else`)
  if ((RANK[parent.kind] ?? 9) >= (RANK[kind] ?? 0)) throw new PlaceError(`${KIND_WORDS[kind]} cannot sit under ${nameOf(parent, siteName)}, which is ${KIND_WORDS[parent.kind]}: a place sits under the site or a place of a higher kind`)
}

async function sitePlace(conn: Conn, orgId: number) {
  const site = await siteOf(conn, orgId)
  const [r] = await rows(conn, `SELECT cost_center_id FROM cost_centers WHERE org_id = ? AND facility_id = ? AND place_kind = 'site'`, [orgId, site.facilityId])
  if (!r) throw new PlaceError('The site has no place to put the map under yet')
  return { ...site, placeId: Number(r.cost_center_id) }
}

const where = (p: PlaceRow, parent: PlaceRow | null, siteName: string) => `${p.name}, ${KIND_WORDS[p.kind]} under ${parent ? nameOf(parent, siteName) : 'the site'}`

export async function addPlace(conn: Conn, orgId: number, userId: number, o: { name: unknown; kind: unknown; parentId?: number | null; note?: string }): Promise<number> {
  const site = await sitePlace(conn, orgId)
  const name = cleanName(o.name), kind = cleanKind(o.kind)
  const parent = await placeRow(conn, orgId, o.parentId ?? site.placeId)
  if (parent.facilityId !== site.facilityId) throw new PlaceError('That place is at another site')
  fits(parent, kind, site.name)
  await nameFree(conn, orgId, site.facilityId, name, null)
  const base = `${{ line: 'LN', stage: 'ST', operation: 'OP', task: 'TK' }[kind]}-${name.toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 12) || 'X'}`
  let code = base, n = 2
  while ((await rows(conn, `SELECT 1 AS ok FROM cost_centers WHERE facility_id = ? AND code = ?`, [site.facilityId, code])).length) code = `${base}-${n++}`
  const id = await insertId(conn, `INSERT INTO cost_centers (org_id, facility_id, code, center_name, center_kind, parent_id, place_kind) VALUES (?, ?, ?, ?, 'production', ?, ?)`, 'cost_center_id', [orgId, site.facilityId, code, name, parent.id, kind])
  await event(conn, orgId, userId, { id, facilityId: site.facilityId }, 'made', null, `${name}, ${KIND_WORDS[kind]} under ${nameOf(parent, site.name)}`, o.note)
  return id
}

/** The places under a place, all the way down. */
async function below(conn: Conn, orgId: number, id: number): Promise<PlaceRow[]> {
  const all = (await rows(conn, `SELECT cost_center_id, facility_id, center_name, place_kind, parent_id, is_active FROM cost_centers WHERE org_id = ?`, [orgId]))
    .map((r) => ({ id: Number(r.cost_center_id), facilityId: Number(r.facility_id), name: String(r.center_name), kind: String(r.place_kind), parentId: r.parent_id == null ? null : Number(r.parent_id), active: !!r.is_active }))
  const out: PlaceRow[] = []
  const walk = (at: number) => { for (const c of all.filter((x) => x.parentId === at)) { out.push(c); walk(c.id) } }
  walk(id)
  return out
}

export async function updatePlace(conn: Conn, orgId: number, userId: number, id: number, o: { name?: unknown; kind?: unknown; parentId?: number | null; note?: string }): Promise<void> {
  const site = await sitePlace(conn, orgId)
  const p = await placeRow(conn, orgId, id)
  if (p.kind === 'site') throw new PlaceError("The site's own name is set on Site, and it sits under nothing")
  if (!p.active) throw new PlaceError(`${p.name} is retired: restore it before changing it`)
  const name = o.name === undefined ? p.name : cleanName(o.name)
  const kind = o.kind === undefined ? p.kind : cleanKind(o.kind)
  const parentId = o.parentId === undefined ? p.parentId : o.parentId ?? site.placeId
  const parent = parentId == null ? null : await placeRow(conn, orgId, parentId)
  const kids = await below(conn, orgId, id)
  if (parent) {
    if (parent.id === id || kids.some((k) => k.id === parent.id)) throw new PlaceError(`${p.name} cannot sit under ${nameOf(parent, site.name)}, which is inside it`)
    fits(parent, kind, site.name)
  }
  const direct = kids.filter((k) => k.parentId === id && k.active)
  const blocked = direct.find((k) => (RANK[k.kind] ?? 9) <= (RANK[kind] ?? 0))
  if (blocked) throw new PlaceError(`${p.name} holds ${blocked.name} (${KIND_WORDS[blocked.kind]}), so it cannot become ${KIND_WORDS[kind]}: move ${blocked.name} first`)
  if (name.toLowerCase() !== p.name.toLowerCase()) await nameFree(conn, orgId, p.facilityId, name, id)
  const was = await placeRow(conn, orgId, p.parentId ?? site.placeId)
  await conn.query(`UPDATE cost_centers SET center_name = ?, place_kind = ?, parent_id = ?, updated_at = now() WHERE org_id = ? AND cost_center_id = ?`, [name, kind, parent?.id ?? null, orgId, id])
  if (name !== p.name) await event(conn, orgId, userId, p, 'renamed', p.name, name, o.note)
  if (kind !== p.kind) await event(conn, orgId, userId, p, 'kind', KIND_WORDS[p.kind], KIND_WORDS[kind], o.note)
  if (parent && parent.id !== p.parentId) await event(conn, orgId, userId, p, 'moved', `under ${nameOf(was, site.name)}`, `under ${nameOf(parent, site.name)}`, o.note)
}

/** What still uses a place: the steps of products' current recipes done there, and the products made there. */
async function usedBy(conn: Conn, orgId: number, id: number): Promise<string[]> {
  const steps = await rows(conn, `SELECT DISTINCT p.product_name, o.seq, o.operation_name FROM operations o JOIN recipes r ON r.recipe_id = o.recipe_id AND r.org_id = o.org_id
                                    JOIN products p ON p.item_id = r.item_id AND p.org_id = r.org_id
                                   WHERE o.org_id = ? AND o.work_centre_id = ? AND r.valid_to IS NULL ORDER BY 1, 2`, [orgId, id])
  const made = await rows(conn, `SELECT DISTINCT p.product_name FROM recipes r JOIN products p ON p.item_id = r.item_id AND p.org_id = r.org_id WHERE r.org_id = ? AND r.made_at = ? AND r.valid_to IS NULL ORDER BY 1`, [orgId, id])
  return [...steps.map((s) => `${s.product_name} step ${s.seq} ${s.operation_name}`), ...made.map((m) => `${m.product_name} (made here)`)]
}

export async function retirePlace(conn: Conn, orgId: number, userId: number, id: number, note?: string): Promise<void> {
  const p = await placeRow(conn, orgId, id)
  if (p.kind === 'site') throw new PlaceError('The site itself is not retired from the map')
  if (!p.active) return
  const kids = (await below(conn, orgId, id)).filter((k) => k.parentId === id && k.active)
  if (kids.length) throw new PlaceError(`${p.name} still holds ${kids.map((k) => k.name).join(', ')}: move or retire ${kids.length === 1 ? 'it' : 'them'} first`)
  const used = await usedBy(conn, orgId, id)
  if (used.length) throw new PlaceError(`${p.name} is still in use: ${used.slice(0, 5).join('; ')}${used.length > 5 ? ` and ${used.length - 5} more` : ''}. Move ${used.length === 1 ? 'it' : 'them'} to another place first`)
  await conn.query(`UPDATE cost_centers SET is_active = false, updated_at = now() WHERE org_id = ? AND cost_center_id = ?`, [orgId, id])
  await event(conn, orgId, userId, p, 'retired', p.name, null, note)
}

export async function restorePlace(conn: Conn, orgId: number, userId: number, id: number, note?: string): Promise<void> {
  const site = await sitePlace(conn, orgId)
  const p = await placeRow(conn, orgId, id)
  if (p.active) return
  const parent = await placeRow(conn, orgId, p.parentId ?? site.placeId)
  if (!parent.active) throw new PlaceError(`${p.name} sat under ${parent.name}, which is retired: restore ${parent.name} first`)
  await nameFree(conn, orgId, p.facilityId, p.name, id)
  await conn.query(`UPDATE cost_centers SET is_active = true, updated_at = now() WHERE org_id = ? AND cost_center_id = ?`, [orgId, id])
  await event(conn, orgId, userId, p, 'restored', null, where(p, parent, site.name), note)
}

export interface DriverInput {
  basis: unknown
  label: unknown
  /** A resource: the Library item (its id in the Library), how much per basis, in a unit. */
  itemId?: string | null
  quantity?: unknown
  unit?: unknown
  /** A rate: money per basis. */
  amount?: unknown
  currency?: unknown
  /** R5a: per run only, a time (a setup), in minutes: priced at the place's hourly rates. */
  minutes?: unknown
  source: unknown
  sourceKind?: unknown
  sourceUrl?: unknown
  sourceYear?: unknown
  note?: string
}

const positive = (v: unknown, what: string): Decimal => {
  const raw = String(v ?? '').trim()
  if (/\d\s*(to|-|–|—|\.\.)\s*\d/i.test(raw)) throw new PlaceError(`${what} is one value, and ${raw} is a range: which value does the plant use?`)
  let d: Decimal
  try { d = new Decimal(raw) } catch { throw new PlaceError(`${what} is a number, such as 12.5`) }
  if (!d.isFinite() || d.lt(0)) throw new PlaceError(`${what} is a number of zero or more`)
  return d
}

/**
 * Set a driver on a place: a resource or a rate, per hour, per piece or per year. The current row of that basis and
 * label is ended and this one added (an unchanged driver adds nothing). library: the company's Library, to check the
 * unit turns into the item's price or factor unit before it is kept.
 */
export async function setDriver(conn: Conn, orgId: number, userId: number, placeId: number, o: DriverInput, library: Record<string, Item>, opts?: { fromPool?: boolean }): Promise<number | null> {
  const p = await placeRow(conn, orgId, placeId)
  if (!p.active) throw new PlaceError(`${p.name} is retired: restore it before setting what it carries`)
  const basis = String(o.basis ?? '').trim().toLowerCase()
  if (!['hour', 'piece', 'year', 'batch'].includes(basis)) throw new PlaceError('A driver is per hour of a step there, per piece through it, per run, or per year standing')
  const label = String(o.label ?? '').replace(/\s+/g, ' ').trim()
  if (!label) throw new PlaceError('A driver needs a name a person knows it by, such as Laser power or Operator')
  if (label.toLowerCase() === POOL_RATE.toLowerCase() && !opts?.fromPool) throw new PlaceError(`${POOL_RATE} is worked out from the place's pool and capacity: give a typed rate another name`)
  if (label.length > 120) throw new PlaceError('A driver name is at most 120 characters')
  const source = String(o.source ?? '').trim()
  if (!source) throw new PlaceError('A driver needs where it comes from: a nameplate, a meter reading, a time study, a quote')
  const kind = String(o.sourceKind ?? 'typed').trim().toLowerCase()
  if (!(SOURCE_KINDS as readonly string[]).includes(kind)) throw new PlaceError(`Where it comes from is one of: ${SOURCE_KINDS.join(', ')}`)
  const year = o.sourceYear == null || o.sourceYear === '' ? null : Number(o.sourceYear)
  if (year != null && !(Number.isInteger(year) && year >= 1900 && year <= 2200)) throw new PlaceError('The year is four digits')
  const url = o.sourceUrl == null || o.sourceUrl === '' ? null : String(o.sourceUrl).trim().slice(0, 500)

  let itemRow: number | null = null, quantity: string | null = null, unit: string | null = null, amount: string | null = null, currency: string | null = null
  let minutes: string | null = null
  if (o.minutes != null && o.minutes !== '') {
    // R5a: a time per run (a setup): no item and no money; the place's hourly rates price it.
    if (basis !== 'batch') throw new PlaceError('A time is per run only (a setup): a time per hour or per piece is the step\'s own time, on its routing')
    if (o.itemId || (o.amount != null && o.amount !== '')) throw new PlaceError('A driver per run is a time, a resource or a rate: one of them')
    const m = positive(o.minutes, 'The time per run')
    if (m.lte(0)) throw new PlaceError('The time per run is more than zero minutes')
    minutes = m.toFixed()
  } else if (o.itemId) {
    const item = library[String(o.itemId)]
    if (!item) throw new PlaceError('That item is not in the Library: add it there first')
    const q = positive(o.quantity, 'How much')
    unit = String(o.unit ?? '').trim()
    if (!unit) throw new PlaceError(`Say the unit of ${item.name} (kWh, MMBtu, h, kg)`)
    if (unit.length > 20) throw new PlaceError('A unit is at most 20 characters')
    // The engine prices and factors it by the item's own units: a unit that turns into neither is said now, not later.
    const to = [item.prices[0]?.perUnit, item.factors[0]?.perUnit].filter((u): u is string => !!u)
    if (to.length && to.every((u) => 'problem' in convert(new Decimal(1), unit!, u, item))) throw new PlaceError(`${unit} does not turn into ${[...new Set(to)].join(' or ')}, the unit ${item.name} is priced or factored in: use that unit`)
    const [r] = await rows(conn, `SELECT item_id FROM stock_items WHERE org_id = ? AND item_key = ?`, [orgId, item.id])
    if (!r) throw new PlaceError('That item is not in the Library: add it there first')
    itemRow = Number(r.item_id)
    quantity = q.toFixed()
  } else {
    if (o.amount == null || o.amount === '') throw new PlaceError('A driver is a resource from the Library (with how much) or a rate (with an amount of money)')
    if (basis === 'year') throw new PlaceError('A rate per year rides on no step and reaches no product: set it per hour or per piece, or as a resource')
    amount = positive(o.amount, 'The rate').toFixed()
    currency = String(o.currency ?? 'USD').trim().toUpperCase()
    if (!/^[A-Z]{3}$/.test(currency)) throw new PlaceError('A currency is three letters, such as USD')
  }
  const [current] = await rows(conn, `SELECT * FROM place_drivers WHERE org_id = ? AND cost_center_id = ? AND basis = ? AND lower(label) = lower(?) AND ended_at IS NULL`, [orgId, placeId, basis, label])
  const num = (a: unknown, b: string | null) => (a == null ? b == null : b != null && new Decimal(String(a)).eq(b))
  const txt = (a: unknown, b: string | null) => (a == null ? null : String(a).trim()) === b
  if (current && (current.item_id == null ? null : Number(current.item_id)) === itemRow && num(current.quantity, quantity) && txt(current.unit, unit) && num(current.amount, amount) && num(current.minutes, minutes)
    && txt(current.currency, currency) && current.source === source && current.source_kind === kind && (current.source_url ?? null) === url
    && (current.source_year == null ? null : Number(current.source_year)) === year) return null
  if (current) await conn.query(`UPDATE place_drivers SET ended_at = now(), ended_by = ? WHERE org_id = ? AND driver_id = ?`, [userId, orgId, current.driver_id])
  // R5a: a typed hourly rate and the rate worked out from the place's pool each end the other (both kept in the history).
  if (basis === 'hour' && amount != null) {
    const other = opts?.fromPool ? `lower(label) <> lower(?)` : `lower(label) = lower(?)`
    await conn.query(
      `UPDATE place_drivers SET ended_at = now(), ended_by = ?, note = ? WHERE org_id = ? AND cost_center_id = ? AND basis = 'hour' AND amount IS NOT NULL AND ended_at IS NULL AND ${other}`,
      [userId, opts?.fromPool ? `replaced by ${POOL_RATE.toLowerCase()}` : `replaced by the typed rate ${label}`, orgId, placeId, POOL_RATE],
    )
  }
  return insertId(conn, `INSERT INTO place_drivers (org_id, facility_id, cost_center_id, basis, label, item_id, quantity, unit, amount, currency, minutes, source, source_url, source_kind, source_year, note, added_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, 'driver_id',
    [orgId, p.facilityId, placeId, basis, label, itemRow, quantity, unit, amount, currency, minutes, source.slice(0, 255), url, kind, year, o.note?.trim().slice(0, 500) || null, userId])
}

export async function endDriver(conn: Conn, orgId: number, userId: number, driverId: number, note?: string): Promise<void> {
  const [d] = await rows(conn, `SELECT driver_id, ended_at FROM place_drivers WHERE org_id = ? AND driver_id = ?`, [orgId, driverId])
  if (!d) throw new PlaceError('That driver is not on the map')
  if (d.ended_at != null) return
  await conn.query(`UPDATE place_drivers SET ended_at = now(), ended_by = ?, note = coalesce(?, note) WHERE org_id = ? AND driver_id = ?`, [userId, note?.trim().slice(0, 500) || null, orgId, driverId])
}

/** A place's history: its events and every driver it has carried, newest first, with who. */
export async function placeHistory(conn: Conn, orgId: number, placeId: number) {
  await placeRow(conn, orgId, placeId)
  const who = `(SELECT coalesce(nullif(btrim(a.full_name), ''), a.username) FROM account a WHERE a.id = %s)`
  const events = await rows(conn, `SELECT e.action, e.before_text, e.after_text, e.note, e.done_at, ${who.replace('%s', 'e.done_by')} AS by FROM place_events e WHERE e.org_id = ? AND e.cost_center_id = ? ORDER BY e.done_at DESC, e.event_id DESC`, [orgId, placeId])
  const drivers = await rows(conn, `SELECT d.*, s.item_name, ${who.replace('%s', 'd.added_by')} AS added_name, ${who.replace('%s', 'd.ended_by')} AS ended_name FROM place_drivers d LEFT JOIN stock_items s ON s.item_id = d.item_id AND s.org_id = d.org_id
                                     WHERE d.org_id = ? AND d.cost_center_id = ? ORDER BY d.added_at DESC, d.driver_id DESC`, [orgId, placeId])
  return {
    events: events.map((e) => ({ action: String(e.action), before: e.before_text ?? null, after: e.after_text ?? null, note: e.note ?? null, at: new Date(e.done_at).toISOString(), by: e.by ?? null })),
    drivers: drivers.map((d) => ({
      id: Number(d.driver_id), basis: String(d.basis), label: String(d.label), item: d.item_name ?? null, quantity: d.quantity == null ? null : new Decimal(d.quantity).toFixed(), unit: d.unit ?? null,
      amount: d.amount == null ? null : new Decimal(d.amount).toFixed(), currency: d.currency == null ? null : String(d.currency).trim(),
      source: { label: String(d.source), kind: d.source_kind as Source['kind'], ...(d.source_url ? { url: String(d.source_url) } : {}), ...(d.source_year != null ? { year: Number(d.source_year) } : {}) },
      note: d.note ?? null, addedAt: new Date(d.added_at).toISOString(), addedBy: d.added_name ?? null, endedAt: d.ended_at == null ? null : new Date(d.ended_at).toISOString(), endedBy: d.ended_name ?? null,
    })),
  }
}
