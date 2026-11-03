// Demarcation (V2 Phase 2d, migrate-203): how a plant is cut up, so every
// journal line says where its money and carbon belong. Facilities hold cost
// centres and meters; the plant's own chart of accounts (as its accounting
// system exports it) is mapped once onto these books' accounts. Every query
// names the organisation (row-level security is the second wall).

import { z } from 'zod'
import type { Conn } from './books'

const flag = (v: unknown) => v === true || Number(v) === 1

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}

/**
 * The first facility and its general cost centre, made the default for
 * lines that name none, unless the organisation has a facility already.
 * Returns whether it made them.
 */
export async function seedSite(conn: Conn, orgId: number): Promise<boolean> {
  if ((await rowsOf(conn, `SELECT 1 AS ok FROM facilities WHERE org_id = ? LIMIT 1`, [orgId])).length) return false
  const [f] = await conn.query(`INSERT INTO facilities (org_id, facility_name) VALUES (?, 'Main site')`, [orgId])
  const facilityId = Number((f as any).insertId)
  const [c] = await conn.query(
    `INSERT INTO cost_centers (org_id, facility_id, code, center_name, center_kind) VALUES (?, ?, 'GEN', 'General', 'administration')`,
    [orgId, facilityId],
  )
  await conn.query(`UPDATE org_settings SET default_cost_center_id = ? WHERE org_id = ?`, [Number((c as any).insertId), orgId])
  return true
}

// ── facilities ────────────────────────────────────────────────────────────

export const FacilityBody = z
  .object({
    facility_name: z.string().trim().min(1).max(160),
    naics_code: z.string().regex(/^[0-9]{6}$/, 'a six-digit NAICS code, such as 332813').nullable().optional(),
    region_code: z.string().trim().min(1).max(20).nullable().optional(),
  })
  .strict()
export const FacilityPatch = FacilityBody.partial().extend({ is_active: z.boolean().optional() }).strict()

export async function listFacilities(conn: Conn, orgId: number, facilityId?: number) {
  const rows = await rowsOf(
    conn,
    `SELECT facility_id, facility_name, naics_code, region_code, is_active FROM facilities
      WHERE org_id = ? AND (?::integer IS NULL OR facility_id = ?::integer) ORDER BY facility_name, facility_id`,
    [orgId, facilityId ?? null, facilityId ?? null],
  )
  return rows.map((r) => ({ ...r, facility_id: Number(r.facility_id), is_active: flag(r.is_active) }))
}

// ── cost centres ──────────────────────────────────────────────────────────

const CENTER_KIND = z.enum(['production', 'service', 'administration'])
export const CostCenterBody = z
  .object({
    facility_id: z.number().int().positive(),
    code: z.string().trim().min(1).max(20),
    center_name: z.string().trim().min(1).max(120),
    center_kind: CENTER_KIND.optional(),
  })
  .strict()
export const CostCenterPatch = z
  .object({
    center_name: z.string().trim().min(1).max(120).optional(),
    center_kind: CENTER_KIND.optional(),
    is_active: z.boolean().optional(),
    /** Make it the centre a line takes when it names none. */
    is_default: z.literal(true).optional(),
  })
  .strict()

export async function listCostCenters(conn: Conn, orgId: number, costCenterId?: number) {
  const rows = await rowsOf(
    conn,
    `SELECT c.cost_center_id, c.facility_id, f.facility_name, c.code, c.center_name, c.center_kind, c.is_active,
            (s.default_cost_center_id = c.cost_center_id) AS is_default
       FROM cost_centers c
       JOIN facilities f ON f.facility_id = c.facility_id AND f.org_id = c.org_id
       LEFT JOIN org_settings s ON s.org_id = c.org_id
      WHERE c.org_id = ? AND (?::integer IS NULL OR c.cost_center_id = ?::integer)
      ORDER BY f.facility_name, c.code COLLATE "C"`,
    [orgId, costCenterId ?? null, costCenterId ?? null],
  )
  return rows.map((r) => ({
    ...r,
    cost_center_id: Number(r.cost_center_id),
    facility_id: Number(r.facility_id),
    is_active: flag(r.is_active),
    is_default: flag(r.is_default),
  }))
}

// ── meters ────────────────────────────────────────────────────────────────

/** IEC CIM ServiceKind names (TC57), as Green Button's ESPI uses them. */
export const SERVICE_KINDS = ['electricity', 'naturalGas', 'propane', 'fuelOil2', 'lpg', 'water', 'sewerage', 'refuse', 'steam', 'heat', 'air', 'other'] as const

export const MeterBody = z
  .object({
    facility_id: z.number().int().positive(),
    cost_center_id: z.number().int().positive().nullable().optional(),
    service_kind: z.enum(SERVICE_KINDS),
    utility_name: z.string().trim().min(1).max(120).nullable().optional(),
    account_number: z.string().trim().min(1).max(60).nullable().optional(),
    meter_number: z.string().trim().min(1).max(60).nullable().optional(),
    unit: z.string().trim().min(1).max(20),
  })
  .strict()
export const MeterPatch = MeterBody.omit({ facility_id: true, service_kind: true }).partial().extend({ is_active: z.boolean().optional() }).strict()

export async function listMeters(conn: Conn, orgId: number, meterId?: number) {
  const rows = await rowsOf(
    conn,
    `SELECT meter_id, facility_id, cost_center_id, service_kind, utility_name, account_number, meter_number, unit, is_active
       FROM meters WHERE org_id = ? AND (?::integer IS NULL OR meter_id = ?::integer) ORDER BY facility_id, service_kind, meter_id`,
    [orgId, meterId ?? null, meterId ?? null],
  )
  return rows.map((r) => ({
    ...r,
    meter_id: Number(r.meter_id),
    facility_id: Number(r.facility_id),
    cost_center_id: r.cost_center_id === null ? null : Number(r.cost_center_id),
    is_active: flag(r.is_active),
  }))
}

// ── the plant's own chart ─────────────────────────────────────────────────

/**
 * Accounts as the plant's system exports them. QuickBooks Online's chart
 * import takes Account Name, Type, Detail Type and an optional Number
 * (Intuit's import guide, read 2026-10-23); other systems give the same
 * three things under their own headings.
 */
export const PlantAccountsBody = z
  .object({
    source_system: z.enum(['quickbooks', 'xero', 'sage', 'netsuite', 'other']),
    accounts: z
      .array(
        z
          .object({
            number: z.string().trim().min(1).max(120).nullable().optional(),
            name: z.string().trim().min(1).max(200),
            type: z.string().trim().min(1).max(60).nullable().optional(),
            detail_type: z.string().trim().min(1).max(60).nullable().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(2000),
  })
  .strict()
export const PlantAccountPatch = z.object({ account_id: z.number().int().positive().nullable() }).strict()

/** Add the plant's accounts; one already there (same system and code) is left as it is. Returns how many were added. */
export async function addPlantAccounts(conn: Conn, orgId: number, body: z.infer<typeof PlantAccountsBody>): Promise<number> {
  let added = 0
  for (const a of body.accounts) {
    const type = [a.type, a.detail_type].filter(Boolean).join(': ') || null
    const [r] = await conn.query(
      `INSERT INTO plant_accounts (org_id, source_system, source_code, source_name, source_type)
       VALUES (?, ?, ?, ?, ?) ON CONFLICT (org_id, source_system, source_code) DO NOTHING`,
      [orgId, body.source_system, a.number ?? a.name, a.name, type?.slice(0, 60) ?? null],
    )
    added += Number((r as any).affectedRows ?? 0)
  }
  return added
}

export async function listPlantAccounts(conn: Conn, orgId: number, plantAccountId?: number) {
  const rows = await rowsOf(
    conn,
    `SELECT p.plant_account_id, p.source_system, p.source_code, p.source_name, p.source_type, p.account_id,
            a.account_number, a.account_name, p.mapped_at
       FROM plant_accounts p LEFT JOIN gl_accounts a ON a.account_id = p.account_id AND a.org_id = p.org_id
      WHERE p.org_id = ? AND (?::integer IS NULL OR p.plant_account_id = ?::integer)
      ORDER BY p.source_system, p.source_code COLLATE "C"`,
    [orgId, plantAccountId ?? null, plantAccountId ?? null],
  )
  return rows.map((r) => ({ ...r, plant_account_id: Number(r.plant_account_id), account_id: r.account_id === null ? null : Number(r.account_id) }))
}
