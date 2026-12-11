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

/**
 * R6.14 item 3 (doc 14): each waste line shipped in a period, with what its kept e-Manifest adds that the books' line
 * does not keep (the waste's handling instructions and its management method, Item 19's code), and the waste it is:
 * its DOT number, else its first federal waste code, else its line, the key Records asks a density by (lib/intake).
 */
export interface ManifestLine {
  manifestId: number
  tracking: string
  shippedOn: string
  transporter: string | null
  billId: number | null
  lineNo: number
  description: string
  quantity: number
  unit: (typeof MANIFEST_UNITS)[number]
  containers: number | null
  containerType: string | null
  codes: string[]
  waste: string
  handling: string | null
  method: { code: string; description: string | null } | null
  /** D1: the kept file says it is a simulation (its handling instructions start SIMULATED), not a record of the plant. */
  simulated: boolean
}

export async function manifestLines(conn: Conn, orgId: number, from: string, to: string): Promise<ManifestLine[]> {
  const [rows] = (await conn.query(
    `SELECT m.manifest_id, m.tracking_number, m.shipped_on::text AS shipped_on, m.transporter, m.bill_id, m.document_id,
            l.line_no, l.description, l.quantity, l.unit, l.containers, l.container_type, l.waste_codes
       FROM waste_manifests m JOIN waste_manifest_lines l ON l.manifest_id = m.manifest_id AND l.org_id = m.org_id
      WHERE m.org_id = ? AND m.shipped_on BETWEEN ?::date AND ?::date ORDER BY m.shipped_on, m.manifest_id, l.line_no`,
    [orgId, from, to],
  )) as any
  const docs = new Map<number, any>()
  const ids = [...new Set((rows as any[]).map((r) => r.document_id).filter((d) => d != null).map(Number))]
  if (ids.length) {
    const [kept] = (await conn.query(`SELECT document_id, bytes FROM document_files WHERE org_id = ? AND document_id = ANY(?::integer[])`, [orgId, ids])) as any
    for (const k of kept as any[]) {
      try { docs.set(Number(k.document_id), JSON.parse(Buffer.from(k.bytes).toString('utf8'))) } catch { /* not JSON: the line's own words stand */ }
    }
  }
  return (rows as any[]).map((r) => {
    const doc = r.document_id == null ? null : docs.get(Number(r.document_id))
    const w = Array.isArray(doc?.wastes) ? doc.wastes.find((x: any) => Number(x?.lineNumber) === Number(r.line_no)) ?? doc.wastes[Number(r.line_no) - 1] : null
    const codes = (Array.isArray(r.waste_codes) ? r.waste_codes : []).map(String)
    const dot = String(w?.dotInformation?.idNumber?.code ?? (/^((UN|NA)\d{4})\b/.exec(String(r.description))?.[1] ?? '')).trim()
    const handling = String(w?.additionalInfo?.handlingInstructions ?? '').trim()
    const method = w?.managementMethod?.code ? { code: String(w.managementMethod.code), description: w.managementMethod.description ? String(w.managementMethod.description) : null } : null
    return {
      manifestId: Number(r.manifest_id), tracking: String(r.tracking_number), shippedOn: String(r.shipped_on), transporter: r.transporter ?? null,
      billId: r.bill_id == null ? null : Number(r.bill_id), lineNo: Number(r.line_no), description: String(r.description), quantity: Number(r.quantity),
      unit: r.unit, containers: r.containers == null ? null : Number(r.containers), containerType: r.container_type ?? null, codes,
      waste: dot || codes[0] || `line ${r.line_no}`, handling: handling || null, method,
      simulated: /^SIMULATED\b/.test(String(doc?.additionalInfo?.handlingInstructions ?? '')),
    }
  })
}
