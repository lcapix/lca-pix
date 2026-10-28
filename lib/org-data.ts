// An organisation's data, all of it (V2 Phase 8): exported for its owner, and
// deleted when its owner asks. "All of it" is found, not listed by hand, so a
// table added later is never missed: every table with an org_id column, and
// every table under the organisation's projects, reached by walking foreign
// keys down from project (a case, its nodes, its flows...). The walk only
// goes down, from a row the organisation owns to rows that refer to it;
// shared reference data (substances, factors, accounts of people) is never
// taken.
//
// The export is JSON Lines (jsonlines.org: one JSON object per line), a file
// per table in a ZIP with a manifest of counts. Columns that hold a secret
// (a token, a password) are left out of it, said so in the manifest.
//
// Deleting removes the organisation's projects (their own foreign keys
// cascade, as a project's delete always has) and then the organisation (its
// tables cascade from it; the books' append-only guards stand aside once the
// organisation's row is gone). What was deleted is recorded, by count only,
// in org_deletions, which outlives it.

import type { Conn } from '@/lib/ledger/books'
import { zip } from '@/lib/exports/zip'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
const ident = (s: string) => `"${s.replace(/"/g, '""')}"`

/** Not the organisation's data: the platform's record of deletions, kept after the organisation is gone. */
const NOT_ORG_DATA = new Set(['org_deletions'])
const SECRET = /(token|password|secret)/i

interface Fk {
  child: string
  child_col: string
  parent: string
  parent_col: string
}

async function catalogue(conn: Conn) {
  const tables = await rowsOf(
    conn,
    `SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables t ON t.table_name = c.table_name AND t.table_schema = c.table_schema
      WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND c.column_name = 'org_id' ORDER BY c.table_name`,
  )
  const fks = (await rowsOf(
    conn,
    `SELECT cl.relname AS child, a.attname AS child_col, pl.relname AS parent, af.attname AS parent_col
       FROM pg_constraint k
       JOIN pg_class cl ON cl.oid = k.conrelid JOIN pg_namespace n ON n.oid = cl.relnamespace AND n.nspname = 'public'
       JOIN pg_class pl ON pl.oid = k.confrelid
       JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
       JOIN pg_attribute af ON af.attrelid = k.confrelid AND af.attnum = k.confkey[1]
      WHERE k.contype = 'f' AND array_length(k.conkey, 1) = 1
      ORDER BY 1, 2, 3`,
  )) as Fk[]
  const columns = await rowsOf(conn, `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`)
  return { orgTables: tables.map((t) => String(t.table_name)).filter((t) => !NOT_ORG_DATA.has(t)), fks, columns }
}

/** Every row of the organisation's data, table by table, and the columns left out as secrets. */
export async function orgData(conn: Conn, orgId: number) {
  const { orgTables, fks, columns } = await catalogue(conn)
  const colsOf = (t: string) => columns.filter((c) => String(c.table_name) === t).map((c) => String(c.column_name))
  const out = new Map<string, any[]>()
  for (const t of orgTables) {
    const order = colsOf(t)[0]
    out.set(t, await rowsOf(conn, `SELECT * FROM ${ident(t)} WHERE org_id = ? ORDER BY ${ident(order)}`, [orgId]))
  }
  // Down from the projects: tables without org_id that refer to rows already taken.
  const orgSet = new Set(orgTables)
  let grew = true
  while (grew) {
    grew = false
    for (const fk of fks) {
      if (orgSet.has(fk.child) || !out.has(fk.parent) || NOT_ORG_DATA.has(fk.child)) continue
      if (fk.parent !== 'project' && !(out.get(fk.parent)!.length && !orgSet.has(fk.parent))) continue
      const ids = [...new Set(out.get(fk.parent)!.map((r) => r[fk.parent_col]).filter((v) => v !== null && v !== undefined))]
      const have = out.get(fk.child) ?? []
      const seen = new Set(have.map((r) => JSON.stringify(r)))
      if (!ids.length) {
        if (!out.has(fk.child)) out.set(fk.child, [])
        continue
      }
      const order = colsOf(fk.child)[0]
      const found = await rowsOf(conn, `SELECT * FROM ${ident(fk.child)} WHERE ${ident(fk.child_col)} = ANY(?) ORDER BY ${ident(order)}`, [ids])
      const fresh = found.filter((r) => !seen.has(JSON.stringify(r)))
      if (fresh.length || !out.has(fk.child)) {
        out.set(fk.child, [...have, ...fresh])
        if (fresh.length) grew = true
      }
    }
  }
  const secrets: string[] = []
  for (const [t, rows] of out) {
    const hidden = colsOf(t).filter((c) => SECRET.test(c))
    if (!hidden.length) continue
    secrets.push(...hidden.map((c) => `${t}.${c}`))
    out.set(t, rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !hidden.includes(k)))))
  }
  return { tables: out, secrets }
}

/** The export: a ZIP of JSON Lines, a file per table, and a manifest of counts. */
export async function exportOrg(conn: Conn, orgId: number) {
  const { tables, secrets } = await orgData(conn, orgId)
  const [org] = await rowsOf(conn, `SELECT org_name FROM organizations WHERE org_id = ?`, [orgId])
  const [migration] = await rowsOf(conn, `SELECT max(filename) AS name FROM schema_migrations`).catch(() => [{ name: null }])
  const names = [...tables.keys()].sort()
  const manifest = {
    organisation: { org_id: orgId, org_name: org?.org_name ?? null },
    exported_at: new Date().toISOString(),
    format: 'JSON Lines (jsonlines.org), one file per table under tables/',
    schema: migration?.name ?? null,
    tables: Object.fromEntries(names.map((t) => [t, tables.get(t)!.length])),
    left_out: { columns: secrets, why: 'secrets (tokens, passwords) are never exported' },
  }
  // Originals are bytes. JSON cannot hold them unchanged, so each file is its
  // own entry in the archive and the table row names that entry.
  const originals: Array<{ name: string; data: Buffer }> = []
  for (const row of tables.get('document_files') ?? []) {
    const raw = Buffer.isBuffer(row.bytes) ? row.bytes : row.bytes instanceof Uint8Array ? Buffer.from(row.bytes) : null
    if (!raw) continue
    const name = `originals/${row.document_id}`
    originals.push({ name, data: raw })
    row.bytes = name
  }
  const files = [
    { name: 'manifest.json', data: JSON.stringify(manifest, null, 2) + '\n' },
    ...names.map((t) => ({ name: `tables/${t}.jsonl`, data: tables.get(t)!.map((r) => JSON.stringify(r)).join('\n') + (tables.get(t)!.length ? '\n' : '') })),
    ...originals,
  ]
  return { manifest, zip: zip(files) }
}

/**
 * Delete the organisation and everything it holds. Returns the counts
 * recorded in org_deletions. The caller has checked it is the owner and
 * that the name was typed back.
 */
export async function deleteOrg(conn: Conn, orgId: number, userId: number) {
  const { tables } = await orgData(conn, orgId)
  const [org] = await rowsOf(conn, `SELECT org_name FROM organizations WHERE org_id = ?`, [orgId])
  if (!org) return null
  const counts = Object.fromEntries([...tables.keys()].sort().map((t) => [t, tables.get(t)!.length]))
  await conn.query(`DELETE FROM project WHERE org_id = ?`, [orgId])
  await conn.query(`DELETE FROM organizations WHERE org_id = ?`, [orgId])
  await conn.query(`INSERT INTO org_deletions (org_id, org_name, deleted_by, rows_deleted) VALUES (?, ?, ?, ?::jsonb)`, [orgId, String(org.org_name), userId, JSON.stringify(counts)])
  return { org_id: orgId, org_name: String(org.org_name), rows_deleted: counts }
}
