// Saved column maps (migrate-229, V2 pilot step 2d). A map is the roles a
// person gave a file's columns, kept for their organisation and that kind of
// file: the connector and the header row. The study import reads the next
// file with the same header row with it, and the screen says so; a changed
// layout (one header added, renamed or moved) is a different file and asks
// again. Run inside withOrg: row-level security keeps each organisation's own.

import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { PoolConnection } from '@/lib/db'
import { checkColumnRoles, IGNORE, type ColumnRoles, type StructuredConnector } from './column-roles'

const rowsOf = async (conn: PoolConnection, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}

/**
 * The key of a header row: sha256 of its headers in order, each trimmed,
 * lower-cased and with runs of spaces made one. "Cost pp " and "cost pp" are
 * the same column; "Qty" and "Quantity" are not.
 */
export function headerKey(headers: string[]): string {
  const norm = headers.map((h) => String(h ?? '').trim().toLowerCase().replace(/\s+/g, ' '))
  return createHash('sha256').update(norm.join('\u001f')).digest('hex')
}

export interface SavedMap {
  map_id: number
  roles: ColumnRoles
  source_file: string | null
  updated_at: string
  updated_by_name: string | null
}

/** The organisation's map for this connector and header row, or null. */
export async function findMap(
  conn: PoolConnection,
  orgId: number,
  connector: StructuredConnector,
  headers: string[],
): Promise<SavedMap | null> {
  const [row] = await rowsOf(
    conn,
    `SELECT m.map_id, m.roles, m.source_file, m.updated_at, a.full_name
       FROM import_column_maps m LEFT JOIN account a ON a.id = m.updated_by
      WHERE m.org_id = ? AND m.connector = ? AND m.header_key = ?`,
    [orgId, connector, headerKey(headers)],
  )
  if (!row) return null
  // A map that no longer fits the readers (a role renamed since) is not used.
  const checked = checkColumnRoles(connector, row.roles, headers)
  if (!checked.ok) return null
  return {
    map_id: Number(row.map_id),
    roles: checked.roles,
    source_file: row.source_file ?? null,
    updated_at: new Date(row.updated_at).toISOString(),
    updated_by_name: row.full_name ?? null,
  }
}

export const ColumnMapBody = z
  .object({
    connector: z.enum(['bom', 'routing', 'equipment']),
    headers: z.array(z.string().max(255)).min(1).max(200),
    roles: z.record(z.string().max(255), z.string().max(40)),
    source_file: z.string().max(255).nullable().optional(),
  })
  .strict()
export type ColumnMapBody = z.infer<typeof ColumnMapBody>

export const ForgetMapBody = z
  .object({
    connector: z.enum(['bom', 'routing', 'equipment']),
    headers: z.array(z.string().max(255)).min(1).max(200),
  })
  .strict()

/**
 * Save the map for this header row, replacing the one there. A column with
 * no role is saved as Ignore, so the next file reads with no question left;
 * the screen says so before the person saves.
 */
export async function saveMap(
  conn: PoolConnection,
  orgId: number,
  userId: number,
  body: ColumnMapBody,
): Promise<{ ok: true; map_id: number; roles: ColumnRoles } | { ok: false; error: string }> {
  if (new Set(body.headers).size !== body.headers.length) return { ok: false, error: 'headers: a header row with the same header twice' }
  const checked = checkColumnRoles(body.connector, body.roles, body.headers)
  if (!checked.ok) return checked
  const roles: ColumnRoles = {}
  for (const h of body.headers) roles[h] = checked.roles[h] ?? IGNORE
  // The runner returns the map's id for an insert and for the update over it (lib/db-dialect.ts IDENTITY).
  const [res] = await conn.query(
    `INSERT INTO import_column_maps (org_id, connector, header_key, headers, roles, source_file, created_by, updated_by)
     VALUES (?, ?, ?, ?::jsonb, ?::jsonb, ?, ?, ?)
     ON CONFLICT (org_id, connector, header_key)
     DO UPDATE SET headers = EXCLUDED.headers, roles = EXCLUDED.roles, updated_by = EXCLUDED.updated_by`,
    [orgId, body.connector, headerKey(body.headers), JSON.stringify(body.headers), JSON.stringify(roles), body.source_file ?? null, userId, userId],
  )
  return { ok: true, map_id: Number((res as any).insertId), roles }
}

/** Forget the map for this header row. False when there was none. */
export async function forgetMap(
  conn: PoolConnection,
  orgId: number,
  connector: StructuredConnector,
  headers: string[],
): Promise<boolean> {
  const [r] = await conn.query(
    `DELETE FROM import_column_maps WHERE org_id = ? AND connector = ? AND header_key = ?`,
    [orgId, connector, headerKey(headers)],
  )
  return Number((r as any).affectedRows ?? 0) > 0
}
