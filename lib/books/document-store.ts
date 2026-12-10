// Where an original is kept (V2 Phase 11.1). Postgres today; a private blob
// store can replace this object without changing the routes.

import { checkRoom } from '@/lib/uploads/room'
import { createHash } from 'node:crypto'
import type { Conn } from '@/lib/ledger/books'
import { recognise, type RecognisedKind } from './recognise'

export interface OriginalKey {
  orgId: number
  documentId: number
}

export interface OriginalBody {
  mediaType: string
  bytes: Buffer
  recognised: string
}

/** The bytes of one kept file. A blob store implements the same two calls. */
export interface DocumentStore {
  save(key: OriginalKey, file: OriginalBody): Promise<void>
  read(key: OriginalKey): Promise<OriginalBody | null>
}

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}

export function postgresDocumentStore(conn: Conn): DocumentStore {
  return {
    async save(key, file) {
      await conn.query(
        `INSERT INTO document_files (document_id, org_id, media_type, size_bytes, bytes, recognised) VALUES (?, ?, ?, ?, ?, ?)`,
        [key.documentId, key.orgId, file.mediaType, file.bytes.length, file.bytes, file.recognised],
      )
    },
    async read(key) {
      const [row] = await rowsOf(
        conn,
        `SELECT media_type, bytes, recognised FROM document_files WHERE org_id = ? AND document_id = ?`,
        [key.orgId, key.documentId],
      )
      if (!row) return null
      const bytes = Buffer.isBuffer(row.bytes) ? row.bytes : Buffer.from(row.bytes)
      return { mediaType: String(row.media_type), bytes, recognised: String(row.recognised) }
    },
  }
}

export interface KeptDocument {
  document_id: number
  file_name: string | null
  content_hash: string
  doc_kind: string
  media_type: string
  size_bytes: number
  recognised: RecognisedKind
  received_at: string
  /** kept: no reader filled a draft in; held: a draft waits for a person; approved: posted; rejected: not posted. */
  status: 'kept' | 'held' | 'approved' | 'rejected'
  draft_id: number | null
  /** What the draft becomes (bill, credit memo, utility bill), when there is one. */
  becomes: string | null
  /** The draft's failed checks, while it is held. */
  checks: number
  lines_held: number
  lines_posted: number
  reject_reason: string | null
}

function present(row: any): KeptDocument {
  return {
    document_id: Number(row.document_id),
    file_name: row.file_name === null || row.file_name === undefined ? null : String(row.file_name),
    content_hash: String(row.content_hash),
    doc_kind: String(row.doc_kind),
    media_type: String(row.media_type),
    size_bytes: Number(row.size_bytes),
    recognised: row.recognised as RecognisedKind,
    received_at: String(row.received_at),
    status: row.draft_status ?? 'kept',
    draft_id: row.draft_id == null ? null : Number(row.draft_id),
    becomes: row.becomes ?? null,
    checks: row.draft_status === 'held' ? Number(row.check_count ?? 0) : 0,
    lines_held: row.draft_status === 'held' ? Number(row.line_count ?? 0) : 0,
    lines_posted: row.draft_status === 'approved' ? Number(row.line_count ?? 0) : 0,
    reject_reason: row.reject_reason ?? null,
  }
}

const LIST_SQL = `SELECT d.document_id, d.file_name, d.content_hash, d.doc_kind, d.received_at::text AS received_at,
            f.media_type, f.size_bytes, f.recognised,
            dr.draft_id, dr.status AS draft_status, dr.becomes, dr.reject_reason, jsonb_array_length(dr.checks) AS check_count,
            (SELECT count(*) FROM document_draft_lines l WHERE l.draft_id = dr.draft_id AND l.org_id = dr.org_id) AS line_count
       FROM documents d
       JOIN document_files f ON f.document_id = d.document_id AND f.org_id = d.org_id
       LEFT JOIN document_drafts dr ON dr.document_id = d.document_id AND dr.org_id = d.org_id`

/**
 * Keep these bytes, or return the document already kept for the same bytes.
 * The recognised kind is stored with the file as its media type.
 */
export async function keepOriginal(
  conn: Conn,
  orgId: number,
  userId: number,
  file: { name: string | null; bytes: Buffer },
): Promise<{ document: KeptDocument; duplicate: boolean }> {
  const hash = createHash('sha256').update(file.bytes).digest('hex')
  const seen = await recognise(file.bytes)
  const name = file.name ? file.name.slice(0, 255) : null
  const load = async (id: number) => {
    const [row] = await rowsOf(conn, `${LIST_SQL} WHERE d.org_id = ? AND d.document_id = ?`, [orgId, id])
    return present(row)
  }
  const [existing] = await rowsOf(conn, `SELECT document_id FROM documents WHERE org_id = ? AND content_hash = ?`, [orgId, hash])
  if (existing) return { document: await load(Number(existing.document_id)), duplicate: true }
  // R6.7: one file's limit and the company's, under the company's lock to commit (lib/uploads/room.ts).
  await checkRoom(conn, orgId, name ?? 'The file', file.bytes.length, { lock: true })
  const [inserted] = await conn.query(
    `INSERT INTO documents (org_id, doc_kind, content_hash, file_name, uploaded_by) VALUES (?, 'other', ?, ?, ?)`,
    [orgId, hash, name, userId],
  )
  const documentId = Number((inserted as any).insertId)
  await postgresDocumentStore(conn).save({ orgId, documentId }, { mediaType: seen.mediaType, bytes: file.bytes, recognised: seen.kind })
  return { document: await load(documentId), duplicate: false }
}

/** One kept document with its draft's status; null when it is not in these books. */
export async function getOriginal(conn: Conn, orgId: number, documentId: number): Promise<KeptDocument | null> {
  const [row] = await rowsOf(conn, `${LIST_SQL} WHERE d.org_id = ? AND d.document_id = ?`, [orgId, documentId])
  return row ? present(row) : null
}

/**
 * The books' documents: what is kept for the books (a bill, a statement, an original kept as it came). A file the
 * workspace only reads (an SAP entity, an export, an EPD: its draft becomes 'reading') is not the books' to post, so it
 * is listed on Records with its reading, not here.
 */
export async function listOriginals(conn: Conn, orgId: number): Promise<KeptDocument[]> {
  const rows = await rowsOf(conn, `${LIST_SQL} WHERE d.org_id = ? AND dr.becomes IS DISTINCT FROM 'reading' ORDER BY d.document_id`, [orgId])
  return rows.map((row) => present(row))
}

export async function readOriginal(conn: Conn, orgId: number, documentId: number): Promise<(OriginalBody & { fileName: string | null }) | null> {
  const file = await postgresDocumentStore(conn).read({ orgId, documentId })
  if (!file) return null
  const [doc] = await rowsOf(conn, `SELECT file_name FROM documents WHERE org_id = ? AND document_id = ?`, [orgId, documentId])
  return { ...file, fileName: doc?.file_name == null ? null : String(doc.file_name) }
}
