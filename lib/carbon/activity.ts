/**
 * Refrigerants, travel, commuting and freight as the inventory counts them (sprint V2, T4, C1; migrate-303): the rows a
 * company keeps, each worked out at its published factor when it is asked for, never stored. A row that cannot be
 * counted (a gas with no value) is given back under `uncounted` with its reason.
 */
import type { PoolConnection } from '@/lib/db'
import { money, toDb, type Money } from '@/lib/exact-money'
import { AR6_SOURCE, BLEND_SOURCE, refrigerantCarbon, type GasFamily, type GasUnit } from './refrigerants'
import { freightCarbon, HUB, MODE_WORDS, tripCarbon } from './transport'

type Conn = PoolConnection
const q = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => { const [r] = await conn.query(sql, params); return r as any[] }
const zero = () => money('0')!
const add = (xs: Money[]) => xs.reduce((a, x) => a.plus(x), zero())
/** A stored amount without the column's trailing zeros. */
const plain = (v: unknown): string => money(String(v))!.toFixed()

export interface RefrigerantRow {
  id: number; facilityId: number; day: string; equipment: string; gas: string; gasRead: string | null
  added: string; recovered: string | null; unit: GasUnit; firstFill: boolean; invoice: string | null
  documentId: number | null; source: string; simulated: boolean
  /** Net kg that leaked. */
  netKg: string
  /** Scope 1, kg CO2e; null: not counted, `why` says why. */
  kg: string | null
  outsideKg: string
  byFamily: Partial<Record<GasFamily, string>>
  why: string | null
  /** The sum in words. */
  said: string
}

export async function refrigerantRows(conn: Conn, orgId: number, p: { from: string; to: string; facilityId?: number | null }): Promise<RefrigerantRow[]> {
  const fac = p.facilityId ?? null
  const rows = await q(conn,
    `SELECT refrigerant_event_id, facility_id, serviced_on::text AS day, equipment, gas, quantity_added::text AS added, quantity_recovered::text AS recovered,
            unit, is_first_fill, invoice_number, document_id, source, source_kind::text AS source_kind
       FROM refrigerant_events
      WHERE org_id = ? AND ended_at IS NULL AND serviced_on BETWEEN ?::date AND ?::date AND (?::integer IS NULL OR facility_id = ?::integer)
      ORDER BY serviced_on DESC, refrigerant_event_id DESC`,
    [orgId, p.from, p.to, fac, fac])
  return rows.map((r) => {
    const added = plain(r.added), recovered = r.recovered == null ? null : plain(r.recovered)
    const c = refrigerantCarbon({ gas: String(r.gas), added, recovered, unit: r.unit, firstFill: !!r.is_first_fill })
    return {
      id: Number(r.refrigerant_event_id), facilityId: Number(r.facility_id), day: r.day, equipment: String(r.equipment), gas: String(r.gas), gasRead: c.gas,
      added, recovered, unit: r.unit, firstFill: !!r.is_first_fill, invoice: r.invoice_number ?? null, documentId: r.document_id == null ? null : Number(r.document_id),
      source: String(r.source), simulated: r.source_kind === 'simulated',
      netKg: c.netKg.toFixed(), kg: c.kg === null ? null : c.kg.toFixed(), outsideKg: c.outsideKg.toFixed(),
      byFamily: Object.fromEntries(Object.entries(c.byFamily).map(([f, k]) => [f, (k as Money).toFixed()])), why: c.why, said: c.said,
    }
  })
}

export const TRIP_KINDS = ['travel', 'commuting', 'freight_in', 'freight_out'] as const
export type TripKind = (typeof TRIP_KINDS)[number]
/** The scope 3 category each kind is (GHG Protocol Scope 3 Standard). */
export const CATEGORY_OF: Record<TripKind, 4 | 6 | 7 | 9> = { freight_in: 4, travel: 6, commuting: 7, freight_out: 9 }
export const KIND_SAID: Record<TripKind, string> = { travel: 'Business travel', commuting: 'Commuting', freight_in: 'Freight in', freight_out: 'Freight out' }

export interface ActivityRow {
  id: number; facilityId: number; kind: TripKind; category: number; day: string; what: string | null; mode: string; modeSaid: string
  distance: string; distanceUnit: 'mile' | 'km'; times: number | null; weight: string | null; weightUnit: string | null
  documentId: number | null; row: string | null; source: string; simulated: boolean
  kg: string; said: string
}

export async function activityRows(conn: Conn, orgId: number, p: { from: string; to: string; facilityId?: number | null }): Promise<ActivityRow[]> {
  const fac = p.facilityId ?? null
  const rows = await q(conn,
    `SELECT activity_record_id, facility_id, kind, happened_on::text AS day, description, mode, distance::text AS distance, distance_unit, times,
            quantity::text AS quantity, quantity_unit, document_id, file_row, source, source_kind::text AS source_kind
       FROM activity_records
      WHERE org_id = ? AND ended_at IS NULL AND kind <> 'chemical' AND happened_on BETWEEN ?::date AND ?::date AND (?::integer IS NULL OR facility_id = ?::integer)
      ORDER BY happened_on DESC, activity_record_id DESC`,
    [orgId, p.from, p.to, fac, fac])
  return rows.map((r) => {
    const kind = r.kind as TripKind, distance = plain(r.distance), freight = kind === 'freight_in' || kind === 'freight_out'
    const c = freight
      ? freightCarbon({ mode: r.mode, distance, unit: r.distance_unit, quantity: plain(r.quantity), quantityUnit: r.quantity_unit })
      : tripCarbon({ mode: r.mode, distance, unit: r.distance_unit, times: Number(r.times) })
    return {
      id: Number(r.activity_record_id), facilityId: Number(r.facility_id), kind, category: CATEGORY_OF[kind], day: r.day, what: r.description ?? null, mode: r.mode, modeSaid: MODE_WORDS[r.mode] ?? r.mode,
      distance, distanceUnit: r.distance_unit, times: r.times == null ? null : Number(r.times), weight: freight ? plain(r.quantity) : null, weightUnit: freight ? r.quantity_unit : null,
      documentId: r.document_id == null ? null : Number(r.document_id), row: r.file_row ?? null, source: String(r.source), simulated: r.source_kind === 'simulated',
      kg: c.kg.toFixed(), said: c.said,
    }
  })
}

export interface ActivityCarbon {
  refrigerants: { rows: RefrigerantRow[]; kg: Money; outsideKg: Money; byFamily: Partial<Record<GasFamily, Money>>; sources: Array<{ name: string; url: string }> }
  /** Scope 3 categories 4, 6, 7 and 9: only those with a row. */
  scope3: Array<{ category: 4 | 6 | 7 | 9; kind: TripKind; kg: Money; rows: number; source: { name: string; url: string } }>
  uncounted: Array<{ what: string; quantity: string | null; unit: string | null; reason: string }>
}

/** Everything of the period, for the inventory. */
export async function activityCarbon(conn: Conn, orgId: number, p: { from: string; to: string; facilityId?: number | null }): Promise<ActivityCarbon> {
  const gas = await refrigerantRows(conn, orgId, p), trips = await activityRows(conn, orgId, p)
  const byFamily: Partial<Record<GasFamily, Money>> = {}
  for (const r of gas) for (const [f, k] of Object.entries(r.byFamily)) byFamily[f as GasFamily] = (byFamily[f as GasFamily] ?? zero()).plus(k!)
  return {
    refrigerants: {
      rows: gas, kg: add(gas.filter((r) => r.kg !== null).map((r) => money(r.kg!)!)), outsideKg: add(gas.map((r) => money(r.outsideKg)!)), byFamily, sources: [AR6_SOURCE, BLEND_SOURCE],
    },
    scope3: (Object.keys(CATEGORY_OF) as TripKind[]).filter((k) => trips.some((t) => t.kind === k)).map((k) => {
      const mine = trips.filter((t) => t.kind === k)
      return { category: CATEGORY_OF[k], kind: k, kg: add(mine.map((t) => money(t.kg)!)), rows: mine.length, source: HUB }
    }),
    uncounted: gas.filter((r) => r.kg === null).map((r) => ({ what: `refrigerant ${r.gas} put into ${r.equipment} on ${r.day}`, quantity: toDb(money(r.netKg)!, 6), unit: 'kg', reason: `${r.why} (scope 1)` })),
  }
}

export interface NewRefrigerant { facilityId: number; day: string; equipment: string; gas: string; added: string; recovered?: string | null; unit: GasUnit; firstFill?: boolean; invoice?: string | null; documentId?: number | null; source: string; sourceKind: string }
export async function addRefrigerant(conn: Conn, orgId: number, userId: number, x: NewRefrigerant): Promise<number> {
  const [r] = await conn.query(
    `INSERT INTO refrigerant_events (org_id, facility_id, serviced_on, equipment, gas, quantity_added, quantity_recovered, unit, is_first_fill, invoice_number, document_id, source, source_kind, added_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, x.facilityId, x.day, x.equipment, x.gas, x.added, x.recovered ?? null, x.unit, !!x.firstFill, x.invoice ?? null, x.documentId ?? null, x.source, x.sourceKind, userId])
  return Number((r as any).insertId)
}

export interface NewActivity {
  facilityId: number; kind: TripKind | 'chemical'; day: string; what?: string | null; mode?: string | null; distance?: string | null; distanceUnit?: string | null; times?: number | null
  quantity?: string | null; quantityUnit?: string | null; cas?: string | null; chemicalUse?: string | null; inAlloy?: boolean; documentId?: number | null; row?: string | null; source: string; sourceKind: string
}
export async function addActivity(conn: Conn, orgId: number, userId: number, x: NewActivity): Promise<number> {
  const [r] = await conn.query(
    `INSERT INTO activity_records (org_id, facility_id, kind, happened_on, description, mode, distance, distance_unit, times, quantity, quantity_unit, cas_number, chemical_use, in_alloy, document_id, file_row, source, source_kind, added_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, x.facilityId, x.kind, x.day, x.what ?? null, x.mode ?? null, x.distance ?? null, x.distanceUnit ?? null, x.times ?? null, x.quantity ?? null, x.quantityUnit ?? null,
     x.cas ?? null, x.chemicalUse ?? null, !!x.inAlloy, x.documentId ?? null, x.row ?? null, x.source, x.sourceKind, userId])
  return Number((r as any).insertId)
}

/** Take a row back: it stays, ended, and counts nowhere. False when there is no such current row in this company. */
export async function endRow(conn: Conn, orgId: number, userId: number, table: 'refrigerant_events' | 'activity_records', id: number): Promise<boolean> {
  const key = table === 'refrigerant_events' ? 'refrigerant_event_id' : 'activity_record_id'
  const rows = await q(conn, `UPDATE ${table} SET ended_at = now(), ended_by = ? WHERE org_id = ? AND ${key} = ? AND ended_at IS NULL RETURNING ${key}`, [userId, orgId, id])
  return rows.length === 1
}
