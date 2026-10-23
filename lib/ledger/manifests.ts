// Hazardous waste manifests (V2 Phase 2g, migrate-206): EPA Form 8700-22, as
// its item-by-item instructions set it out. The tracking number is nine
// digits and a three-letter suffix (40 CFR 262.21); each waste line has its
// containers (Table I types), its total quantity in a Table II unit, and up
// to six waste codes (Item 13), such as F006 for electroplating wastewater
// treatment sludge (40 CFR 261.31). A manifest names the hauler's bill for
// the shipment when it is in the books, so waste cost and waste quantity
// meet on one record.

import { z } from 'zod'
import type { Conn } from './books'

export const CONTAINER_TYPES = ['BA', 'CF', 'CM', 'CW', 'CY', 'DF', 'DM', 'DT', 'DW', 'HG', 'TC', 'TP', 'TT'] as const
/** Table II: G gallons, K kilograms, L liters, M metric tons, N cubic metres, P pounds, T tons, Y cubic yards. */
export const MANIFEST_UNITS = ['G', 'K', 'L', 'M', 'N', 'P', 'T', 'Y'] as const

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD')
export const ManifestBody = z
  .object({
    facility_id: z.number().int().positive(),
    tracking_number: z.string().regex(/^[0-9]{9}[A-Z]{3}$/, 'nine digits and a three-letter suffix (40 CFR 262.21)'),
    generator_epa_id: z.string().trim().min(1).max(12).nullable().optional(),
    shipped_on: date,
    transporter: z.string().trim().min(1).max(200).nullable().optional(),
    bill_id: z.number().int().positive().nullable().optional(),
    document_id: z.number().int().positive().nullable().optional(),
    lines: z
      .array(
        z
          .object({
            description: z.string().trim().min(1).max(500),
            containers: z.number().int().positive().nullable().optional(),
            container_type: z.enum(CONTAINER_TYPES).nullable().optional(),
            quantity: z.number().int().positive(),
            unit: z.enum(MANIFEST_UNITS),
            waste_codes: z.array(z.string().trim().min(1).max(10)).min(1).max(6),
          })
          .strict(),
      )
      .min(1)
      .max(4),
  })
  .strict()

export async function listManifests(conn: Conn, orgId: number, id?: number) {
  const [heads] = (await conn.query(
    `SELECT manifest_id, facility_id, tracking_number, generator_epa_id, shipped_on::text AS shipped_on, transporter, bill_id, document_id
       FROM waste_manifests WHERE org_id = ? AND (?::integer IS NULL OR manifest_id = ?::integer) ORDER BY shipped_on DESC, manifest_id DESC LIMIT 500`,
    [orgId, id ?? null, id ?? null],
  )) as any
  if (!(heads as any[]).length) return []
  const [lines] = (await conn.query(
    `SELECT manifest_id, line_no, description, containers, container_type, quantity, unit, waste_codes
       FROM waste_manifest_lines WHERE org_id = ? AND manifest_id = ANY(?::integer[]) ORDER BY manifest_id, line_no`,
    [orgId, (heads as any[]).map((h) => Number(h.manifest_id))],
  )) as any
  return (heads as any[]).map((h) => ({
    ...h,
    manifest_id: Number(h.manifest_id),
    facility_id: Number(h.facility_id),
    bill_id: h.bill_id === null ? null : Number(h.bill_id),
    lines: (lines as any[])
      .filter((l) => Number(l.manifest_id) === Number(h.manifest_id))
      .map((l) => ({ ...l, manifest_id: undefined, quantity: Number(l.quantity), containers: l.containers === null ? null : Number(l.containers) })),
  }))
}

export async function addManifest(conn: Conn, orgId: number, userId: number, m: z.infer<typeof ManifestBody>) {
  const [r] = await conn.query(
    `INSERT INTO waste_manifests (org_id, facility_id, tracking_number, generator_epa_id, shipped_on, transporter, bill_id, document_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, m.facility_id, m.tracking_number, m.generator_epa_id ?? null, m.shipped_on, m.transporter ?? null, m.bill_id ?? null, m.document_id ?? null, userId],
  )
  const id = Number((r as any).insertId)
  for (const [i, l] of m.lines.entries()) {
    await conn.query(
      `INSERT INTO waste_manifest_lines (org_id, manifest_id, line_no, description, containers, container_type, quantity, unit, waste_codes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [orgId, id, i + 1, l.description, l.containers ?? null, l.container_type ?? null, l.quantity, l.unit, l.waste_codes],
    )
  }
  return (await listManifests(conn, orgId, id))[0]
}
